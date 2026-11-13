import SwiftUI
import UIKit
import WidgetKit

/// App-wide state that the web pages report: the look (theme + accent) and
/// any "add to calendar" request.
@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    @Published var theme: String
    @Published var accentHex: String
    @Published var labels: [String: String] = [:]
    @Published var pendingEvent: EventDraft?
    @Published var banner: String?

    /// A short native message at the top of the screen.
    func showBanner(_ text: String) {
        banner = text
        Task {
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if banner == text { banner = nil }
        }
    }

    private init() {
        let d = UserDefaults.standard
        theme = d.string(forKey: "vt.theme") ?? "everyday"
        accentHex = d.string(forKey: "vt.accent") ?? "#C2410C"
        labels = (d.dictionary(forKey: "vt.labels") as? [String: String]) ?? [:]
    }

    var accent: Color { Color(hex: accentHex) }
    var colorScheme: ColorScheme { theme == "everyday" ? .light : .dark }
    var background: Color {
        switch theme {
        case "ink": return Color(hex: "#111214")
        case "departures": return Color(hex: "#07090F")
        default: return Color(hex: "#F4F3EF")
        }
    }

    func label(_ tab: AppTab) -> String {
        if let l = labels[tab.rawValue] { return l }
        switch tab {
        case .open: return "Open"
        case .shifts: return "My shifts"
        case .hours: return "Hours"
        case .alerts: return "Alerts"
        }
    }

    func icon(_ tab: AppTab) -> String {
        let dep = theme == "departures"
        switch tab {
        case .open: return dep ? "airplane.departure" : "magnifyingglass"
        case .shifts: return dep ? "ticket" : "calendar"
        case .hours: return "hourglass"
        case .alerts: return "bell"
        }
    }

    /// Messages posted by the web page with
    /// window.webkit.messageHandlers.voluntrack.postMessage({...}).
    func handle(_ body: [String: Any]) {
        switch body["type"] as? String {
        case "theme":
            let newTheme = body["theme"] as? String ?? "everyday"
            if let a = body["accent"] as? String { accentHex = a }
            if let l = body["labels"] as? [String: String] { labels = l }
            let changed = newTheme != theme
            theme = newTheme
            let d = UserDefaults.standard
            d.set(theme, forKey: "vt.theme")
            d.set(accentHex, forKey: "vt.accent")
            d.set(labels, forKey: "vt.labels")
            if changed { WebPool.shared.resumeAll() }
            if SharedStore.theme != theme || SharedStore.accentHex != accentHex {
                SharedStore.theme = theme
                SharedStore.accentHex = accentHex
                WidgetCenter.shared.reloadAllTimelines()
            }
            updateAppIcon()

        case "shifts":
            let iso = ISO8601DateFormatter()
            iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            let items = (body["items"] as? [[String: Any]] ?? []).compactMap { i -> ShiftInfo? in
                guard let name = i["name"] as? String,
                      let s = i["start"] as? String, let e = i["end"] as? String,
                      let start = iso.date(from: s), let end = iso.date(from: e) else { return nil }
                return ShiftInfo(name: name, org: i["org"] as? String ?? "", start: start, end: end)
            }
            ShiftSync.shared.update(items)

        case "previewLiveActivity":
            if ShiftSync.shared.startPreview() {
                showBanner("Live Activity on. Go to your Home Screen or lock your phone")
            } else {
                showBanner("Turn on Live Activities in Settings → VolunTrack")
            }

        case "addEvent":
            let iso = ISO8601DateFormatter()
            iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            guard let s = body["start"] as? String, let start = iso.date(from: s) else { return }
            let end = (body["end"] as? String).flatMap { iso.date(from: $0) } ?? start.addingTimeInterval(3600)
            let draft = EventDraft(
                title: body["title"] as? String ?? "Volunteer shift",
                location: body["location"] as? String ?? "",
                start: start, end: end,
                allDay: body["allDay"] as? Bool ?? false
            )
            // One tap: save straight to the calendar. If calendar access is
            // turned off, fall back to the New Event screen.
            Task {
                if await CalendarSaver.save(draft) {
                    showBanner("Added to your calendar")
                } else {
                    pendingEvent = draft
                }
            }

        default:
            break
        }
    }

    /// Light -> the default icon, Dark -> Ink, Departures -> Departures.
    private func updateAppIcon() {
        let want: String? = theme == "ink" ? "AppIcon-Ink" : theme == "departures" ? "AppIcon-Departures" : nil
        let app = UIApplication.shared
        guard app.supportsAlternateIcons, app.alternateIconName != want else { return }
        app.setAlternateIconName(want) { _ in }
    }
}

struct EventDraft: Identifiable {
    let id = UUID()
    var title: String
    var location: String
    var start: Date
    var end: Date
    var allDay: Bool
}
