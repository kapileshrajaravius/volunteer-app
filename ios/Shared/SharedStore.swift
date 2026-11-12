// Data the app hands to the widgets, kept in an App Group both can read.

import Foundation

struct ShiftInfo: Codable, Equatable {
    var name: String
    var org: String
    var start: Date
    var end: Date
}

enum SharedStore {
    /// Must match the App Group in project.yml (both targets).
    static let group = "group.com.kapilesh.voluntrack"

    /// Falls back to the app's own storage if the App Group isn't set up,
    /// so the app keeps working (the widgets just stay empty).
    private static var defaults: UserDefaults { UserDefaults(suiteName: group) ?? .standard }

    static var shifts: [ShiftInfo] {
        get {
            guard let data = defaults.data(forKey: "shifts"),
                  let list = try? JSONDecoder().decode([ShiftInfo].self, from: data) else { return [] }
            return list
        }
        set { defaults.set(try? JSONEncoder().encode(newValue), forKey: "shifts") }
    }

    static var theme: String {
        get { defaults.string(forKey: "theme") ?? "everyday" }
        set { defaults.set(newValue, forKey: "theme") }
    }

    static var accentHex: String {
        get { defaults.string(forKey: "accent") ?? "#C2410C" }
        set { defaults.set(newValue, forKey: "accent") }
    }

    /// Upcoming shifts that haven't ended, soonest first.
    static func upcoming(after date: Date = Date()) -> [ShiftInfo] {
        shifts.filter { $0.end > date }.sorted { $0.start < $1.start }
    }
}
