import SwiftUI
import UserNotifications

@main
struct VolunTrackApp: App {
    init() {
        // Lets the 2-hours-before reminder start the countdown when it arrives
        // while the app is open, or when you tap it.
        UNUserNotificationCenter.current().delegate = NotificationDelegate.shared
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

final class NotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationDelegate()

    // Reminder arrives while the app is open: start the countdown right away.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        await MainActor.run { ShiftSync.shared.sync() }
        return [.banner, .sound]
    }

    // Reminder tapped: the app opens and starts the countdown.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        await MainActor.run { ShiftSync.shared.sync() }
    }
}
