import ActivityKit
import Foundation
import UserNotifications
import WidgetKit

/// Keeps the Lock Screen countdown and the 2-hours-before reminders in step
/// with your booked shifts.
///
/// A free (personal-team) app can't start a Live Activity from the background,
/// so the countdown starts when the app is open within 2 hours of a shift:
/// when you open it, when the reminder arrives while it's open, or when you
/// tap the reminder.
@MainActor
final class ShiftSync {
    static let shared = ShiftSync()

    /// How long before a shift the countdown runs.
    static let lead: TimeInterval = 2 * 60 * 60
    private static let reminderPrefix = "vt-shift-"

    private(set) var shifts: [ShiftInfo] {
        get { SharedStore.shifts }
        set { SharedStore.shifts = newValue }
    }

    func update(_ list: [ShiftInfo]) {
        let changed = list != shifts
        shifts = list
        if changed {
            scheduleReminders(list)
            WidgetCenter.shared.reloadAllTimelines()
        }
        sync()
    }

    /// Start, keep or end the countdown for the next shift.
    func sync() {
        let now = Date()
        let next = shifts.filter { $0.end > now }.min { $0.start < $1.start }
        let all = Activity<ShiftAttributes>.activities
        // Previews live for their hour, then go away the next time this runs.
        endAll(all.filter { ($0.attributes.previewEnds ?? .distantFuture) <= now })
        let running = all.filter { $0.attributes.previewEnds == nil }

        guard let next, now >= next.start.addingTimeInterval(-Self.lead) else {
            endAll(running)
            return
        }

        if let same = running.first(where: { $0.attributes.name == next.name && $0.content.state.start == next.start }) {
            endAll(running.filter { $0.id != same.id })
            return
        }

        endAll(running)
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let attributes = ShiftAttributes(
            name: next.name,
            org: next.org,
            accentHex: AppModel.shared.accentHex,
            theme: AppModel.shared.theme
        )
        let content = ActivityContent(
            state: ShiftAttributes.ContentState(start: next.start, end: next.end),
            staleDate: next.end
        )
        _ = try? Activity.request(attributes: attributes, content: content, pushType: nil)
    }

    /// "Try it": shows the next booked shift (or a sample) for one hour.
    /// Returns false if Live Activities are turned off for VolunTrack.
    func startPreview() -> Bool {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
        let now = Date()
        endAll(Activity<ShiftAttributes>.activities.filter { $0.attributes.previewEnds != nil })
        let next = shifts.filter { $0.start > now }.min { $0.start < $1.start }
            ?? ShiftInfo(name: "Sample shift", org: "No shifts booked yet",
                         start: now.addingTimeInterval(2 * 3600), end: now.addingTimeInterval(3.5 * 3600))
        let ends = now.addingTimeInterval(3600)
        let attributes = ShiftAttributes(
            name: next.name,
            org: next.org,
            accentHex: AppModel.shared.accentHex,
            theme: AppModel.shared.theme,
            previewEnds: ends
        )
        let content = ActivityContent(
            state: ShiftAttributes.ContentState(start: next.start, end: next.end),
            staleDate: ends
        )
        return (try? Activity.request(attributes: attributes, content: content, pushType: nil)) != nil
    }

    private func endAll(_ list: [Activity<ShiftAttributes>]) {
        for activity in list {
            Task { await activity.end(nil, dismissalPolicy: .immediate) }
        }
    }

    /// One reminder per upcoming shift, exactly 2 hours before it starts.
    private func scheduleReminders(_ list: [ShiftInfo]) {
        Task {
            let center = UNUserNotificationCenter.current()
            _ = try? await center.requestAuthorization(options: [.alert, .sound])

            let old = await center.pendingNotificationRequests()
                .map(\.identifier)
                .filter { $0.hasPrefix(Self.reminderPrefix) }
            center.removePendingNotificationRequests(withIdentifiers: old)

            let now = Date()
            let time = DateFormatter()
            time.timeStyle = .short
            time.dateStyle = .none

            for shift in list {
                let fire = shift.start.addingTimeInterval(-Self.lead)
                guard fire > now else { continue }

                let content = UNMutableNotificationContent()
                content.title = "\(shift.name) in 2 hours"
                let place = shift.org.isEmpty ? "" : " at \(shift.org)"
                content.body = "Starts at \(time.string(from: shift.start))\(place). Tap to start your countdown."
                content.sound = .default

                let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: fire)
                let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
                let id = Self.reminderPrefix + String(Int(shift.start.timeIntervalSince1970)) + "-" + String(shift.name.hashValue)
                try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
            }
        }
    }
}
