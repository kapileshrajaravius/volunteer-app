import SwiftUI
import WebKit

enum AppTab: String, CaseIterable, Hashable {
    case open, shifts, hours, alerts
}

/// Apple's own tab bar (Liquid Glass on iOS 26). Each tab shows the matching
/// VolunTrack screen; the web page hides its own tab bar inside the app.
struct ContentView: View {
    @ObservedObject private var model = AppModel.shared
    @State private var tab: AppTab = .open
    @Environment(\.scenePhase) private var phase

    var body: some View {
        TabView(selection: $tab) {
            ForEach(AppTab.allCases, id: \.self) { t in
                Tab(model.label(t), systemImage: model.icon(t), value: t) {
                    WebTab(view: t.rawValue)
                        .background(model.background)
                        .ignoresSafeArea()
                }
            }
        }
        .tint(model.accent)
        .preferredColorScheme(model.colorScheme)
        .minimizeTabBarOnScroll()
        .onChange(of: tab) { _, new in
            WebPool.shared.resume(new.rawValue)
        }
        .onChange(of: phase) { _, p in
            if p == .active {
                WebPool.shared.resume(tab.rawValue)
                ShiftSync.shared.sync()
            }
        }
        // Tapping a widget (voluntrack://shifts) opens that tab.
        .onOpenURL { url in
            if let t = AppTab(rawValue: url.host ?? "") { tab = t }
        }
        .overlay(alignment: .top) {
            if let text = model.banner {
                Label(text, systemImage: "checkmark.circle.fill")
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(.regularMaterial, in: Capsule())
                    .padding(.top, 8)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.spring(duration: 0.3), value: model.banner)
        .sheet(item: $model.pendingEvent) { draft in
            EventEditor(draft: draft)
                .ignoresSafeArea()
        }
    }
}

struct WebTab: UIViewRepresentable {
    let view: String

    func makeUIView(context: Context) -> WKWebViewContainer {
        WKWebViewContainer(webView: WebPool.shared.webView(for: view))
    }

    func updateUIView(_ uiView: WKWebViewContainer, context: Context) {}
}

extension View {
    /// iOS 26: the glass tab bar shrinks while you scroll down.
    @ViewBuilder
    func minimizeTabBarOnScroll() -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            self.tabBarMinimizeBehavior(.onScrollDown)
        } else {
            self
        }
        #else
        self
        #endif
    }
}
