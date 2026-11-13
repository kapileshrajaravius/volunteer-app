// Shared by the app and the widget extension: what a shift Live Activity holds.

import ActivityKit
import SwiftUI

struct ShiftAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var start: Date
        var end: Date
    }

    var name: String
    var org: String
    /// The app's accent color when the activity started, as "#RRGGBB".
    var accentHex: String
    /// The look: "everyday", "ink" or "departures".
    var theme: String
    /// Set for a "Try it" preview: when the preview is over.
    var previewEnds: Date? = nil
}

extension Color {
    /// "#C2410C" or "C2410C". Falls back to orange.
    init(hex: String) {
        let s = hex.trimmingCharacters(in: CharacterSet(charactersIn: "# "))
        guard s.count == 6, let v = UInt64(s, radix: 16) else {
            self = .orange
            return
        }
        self.init(
            red: Double((v >> 16) & 0xFF) / 255,
            green: Double((v >> 8) & 0xFF) / 255,
            blue: Double(v & 0xFF) / 255
        )
    }
}
