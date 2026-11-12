import UIKit
import WebKit

/// One web view per tab, kept alive so switching tabs is instant. They share
/// the same storage, so signing in on one tab signs in all of them.
@MainActor
final class WebPool: NSObject, WKNavigationDelegate, WKUIDelegate {
    static let shared = WebPool()

    /// Where the VolunTrack web app is hosted.
    static let base = URL(string: "https://volunteer-app-myimpact.web.app/")!

    private var views: [String: WKWebView] = [:]
    private let bridge = Bridge()

    func webView(for name: String) -> WKWebView {
        if let v = views[name] { return v }

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.add(bridge, name: "voluntrack")

        let v = WKWebView(frame: .zero, configuration: config)
        v.isOpaque = false
        v.backgroundColor = .clear
        v.scrollView.backgroundColor = .clear
        // The page lays itself out around the notch and the glass tab bar.
        v.scrollView.contentInsetAdjustmentBehavior = .never
        v.allowsLinkPreview = false
        v.navigationDelegate = self
        v.uiDelegate = self

        var c = URLComponents(url: Self.base, resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "native", value: "1"), URLQueryItem(name: "view", value: name)]
        v.load(URLRequest(url: c.url!))

        views[name] = v
        return v
    }

    /// Tell a tab it's back on screen so it refreshes.
    func resume(_ name: String) {
        views[name]?.evaluateJavaScript("window.vtResume && window.vtResume()")
    }

    /// Show a short message at the bottom of the visible page.
    func toast(_ message: String) {
        let safe = message.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        for v in views.values {
            v.evaluateJavaScript("window.vtToast && window.vtToast('\(safe)')")
        }
    }

    func resumeAll() {
        for name in views.keys { resume(name) }
    }

    // Links to other sites (MyImpactPage, Google Calendar) open in Safari.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        if let url = navigationAction.request.url,
           let scheme = url.scheme, scheme == "http" || scheme == "https",
           url.host != Self.base.host {
            await UIApplication.shared.open(url)
            return .cancel
        }
        return .allow
    }

    // target="_blank" links and window.open(...) also go to Safari.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            UIApplication.shared.open(url)
        }
        return nil
    }
}

/// Receives messages from the page and passes them to the app.
final class Bridge: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        MainActor.assumeIsolated {
            AppModel.shared.handle(body)
        }
    }
}

/// Hosts a pooled web view so SwiftUI can move it between tab containers.
final class WKWebViewContainer: UIView {
    let webView: WKWebView

    init(webView: WKWebView) {
        self.webView = webView
        super.init(frame: .zero)
        webView.removeFromSuperview()
        webView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: trailingAnchor),
            webView.topAnchor.constraint(equalTo: topAnchor),
            webView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError("not used") }
}
