import EventKit
import EventKitUI
import SwiftUI

/// iPhone's own "New Event" sheet, filled in with the shift. You pick the
/// calendar and tap Add, so the app never needs access to your calendars.
struct EventEditor: UIViewControllerRepresentable {
    let draft: EventDraft
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator { Coordinator(dismiss: dismiss) }

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = draft.title
        event.location = draft.location.isEmpty ? nil : draft.location
        event.startDate = draft.start
        event.endDate = draft.end
        event.isAllDay = draft.allDay
        event.notes = "Volunteer shift booked through VolunTrack."

        let vc = EKEventEditViewController()
        vc.eventStore = store
        vc.event = event
        vc.editViewDelegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: EKEventEditViewController, context: Context) {}

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let dismiss: DismissAction
        init(dismiss: DismissAction) { self.dismiss = dismiss }

        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
            dismiss()
        }
    }
}

/// Saves a shift straight into the default calendar, with a reminder an hour
/// before. Asks once for permission to add events (it can't read your calendar).
enum CalendarSaver {
    @MainActor
    static func save(_ draft: EventDraft) async -> Bool {
        let store = EKEventStore()
        let granted: Bool
        do {
            granted = try await store.requestWriteOnlyAccessToEvents()
        } catch {
            granted = false
        }
        guard granted, let calendar = store.defaultCalendarForNewEvents else { return false }

        let event = EKEvent(eventStore: store)
        event.calendar = calendar
        event.title = draft.title
        event.location = draft.location.isEmpty ? nil : draft.location
        event.startDate = draft.start
        event.endDate = draft.end
        event.isAllDay = draft.allDay
        event.notes = "Volunteer shift booked through VolunTrack."
        if !draft.allDay {
            event.addAlarm(EKAlarm(relativeOffset: -3600))
        }
        do {
            try store.save(event, span: .thisEvent)
            return true
        } catch {
            return false
        }
    }
}
