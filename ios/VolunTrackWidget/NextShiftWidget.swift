import SwiftUI
import WidgetKit

// Home Screen (small, medium) and Lock Screen (rectangle, inline, circle)
// widgets showing your next booked shift. The app keeps the shift list up to
// date whenever it's opened; the widget moves on to the next shift by itself
// when one ends.

struct NextShiftEntry: TimelineEntry {
    let date: Date
    let next: ShiftInfo?
    let after: ShiftInfo?
    let theme: String
    let accentHex: String
}

struct NextShiftProvider: TimelineProvider {
    func placeholder(in context: Context) -> NextShiftEntry {
        NextShiftEntry(
            date: Date(),
            next: ShiftInfo(name: "Story Time Helper", org: "Frisco Public Library",
                            start: Date().addingTimeInterval(2 * 86400), end: Date().addingTimeInterval(2 * 86400 + 5400)),
            after: nil, theme: "everyday", accentHex: "#C2410C"
        )
    }

    func getSnapshot(in context: Context, completion: @escaping (NextShiftEntry) -> Void) {
        let e = entry(at: Date())
        completion(e.next == nil && context.isPreview ? placeholder(in: context) : e)
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NextShiftEntry>) -> Void) {
        let now = Date()
        // One entry now, plus one at each upcoming shift's end so the widget
        // moves on to the next shift without the app being opened.
        var dates = [now]
        dates += SharedStore.upcoming(after: now).prefix(6).map(\.end)
        let entries = dates.map { entry(at: $0) }
        let refresh = Calendar.current.date(byAdding: .hour, value: 6, to: now) ?? now.addingTimeInterval(21600)
        completion(Timeline(entries: entries, policy: .after(refresh)))
    }

    private func entry(at date: Date) -> NextShiftEntry {
        let list = SharedStore.upcoming(after: date)
        return NextShiftEntry(
            date: date,
            next: list.first,
            after: list.dropFirst().first,
            theme: SharedStore.theme,
            accentHex: SharedStore.accentHex
        )
    }
}

struct NextShiftWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextShift", provider: NextShiftProvider()) { entry in
            NextShiftView(entry: entry)
        }
        .configurationDisplayName("Next shift")
        .description("Your next booked volunteer shift.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
    }
}

// MARK: - Views

private func dayTime(_ d: Date) -> String {
    let cal = Calendar.current
    let time = d.formatted(date: .omitted, time: .shortened)
    if cal.isDateInToday(d) { return "Today \(time)" }
    if cal.isDateInTomorrow(d) { return "Tomorrow \(time)" }
    return d.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()) + " · " + time
}

struct NextShiftView: View {
    let entry: NextShiftEntry
    @Environment(\.widgetFamily) private var family

    private var dep: Bool { entry.theme == "departures" }
    private var accent: Color { Color(hex: entry.accentHex) }
    private var label: String { dep ? "NEXT DEPARTURE" : "Next shift" }

    var body: some View {
        content
            .containerBackground(for: .widget) { background }
            .widgetURL(URL(string: "voluntrack://shifts"))
    }

    @ViewBuilder
    private var background: some View {
        switch entry.theme {
        case "departures": Color(hex: "#0E1220")
        case "ink": Color(hex: "#1B1C20")
        default: Color.white
        }
    }

    @ViewBuilder
    private var content: some View {
        switch family {
        case .accessoryInline: inline
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        case .systemMedium: medium.modifier(ThemeScheme(theme: entry.theme))
        default: small.modifier(ThemeScheme(theme: entry.theme))
        }
    }

    // Lock Screen: one line above the clock.
    private var inline: some View {
        Group {
            if let s = entry.next {
                Label("\(s.name) · \(dayTime(s.start))", systemImage: "hourglass")
            } else {
                Label("No shifts booked", systemImage: "hourglass")
            }
        }
    }

    // Lock Screen: small circle with the day (or time, if it's today).
    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 1) {
                Image(systemName: "hourglass")
                    .font(.system(size: 13, weight: .semibold))
                if let s = entry.next {
                    Text(Calendar.current.isDateInToday(s.start)
                         ? s.start.formatted(.dateTime.hour().minute())
                         : s.start.formatted(.dateTime.weekday(.abbreviated)).uppercased())
                        .font(.system(size: 12, weight: .bold, design: .rounded))
                        .minimumScaleFactor(0.6)
                } else {
                    Text("—").font(.system(size: 12, weight: .bold))
                }
            }
        }
    }

    // Lock Screen: rectangle with name, time and how long until it starts.
    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            if let s = entry.next {
                Label(s.name, systemImage: "hourglass")
                    .font(.headline)
                    .lineLimit(1)
                Text(dayTime(s.start))
                    .font(.caption)
                    .lineLimit(1)
                Text(s.start, style: .relative)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            } else {
                Label("No shifts booked", systemImage: "hourglass")
                    .font(.headline)
                Text("Book one in VolunTrack")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // Home Screen, small.
    private var small: some View {
        VStack(alignment: .leading, spacing: 6) {
            header
            if let s = entry.next {
                Text(s.name)
                    .font(dep ? .system(size: 17, weight: .heavy) : .system(size: 17, weight: .bold))
                    .lineLimit(2)
                    .minimumScaleFactor(0.85)
                Spacer(minLength: 0)
                Text(dayTime(s.start))
                    .font(dep ? .system(size: 12, weight: .bold, design: .monospaced) : .caption.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Text(s.start, style: .relative)
                    .font(.caption)
                    .foregroundStyle(accent)
                    .lineLimit(1)
            } else {
                empty
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // Home Screen, medium: the next shift big, the one after small.
    private var medium: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                header
                if let s = entry.next {
                    Text(s.name)
                        .font(.system(size: 19, weight: dep ? .heavy : .bold))
                        .lineLimit(2)
                    if !s.org.isEmpty {
                        Text(s.org)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Text(dayTime(s.start))
                        .font(dep ? .system(size: 12, weight: .bold, design: .monospaced) : .caption.weight(.semibold))
                    Text(s.start, style: .relative)
                        .font(.caption)
                        .foregroundStyle(accent)
                } else {
                    empty
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

            if let a = entry.after {
                VStack(alignment: .leading, spacing: 4) {
                    Text(dep ? "THEN" : "After that")
                        .font(dep ? .system(size: 10, weight: .bold, design: .monospaced) : .caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Text(a.name)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(2)
                    Text(dayTime(a.start))
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
                .padding(10)
                .frame(width: 118, alignment: .topLeading)
                .frame(maxHeight: .infinity, alignment: .topLeading)
                .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    private var header: some View {
        HStack(spacing: 5) {
            Image(systemName: "hourglass")
                .foregroundStyle(accent)
            Text(label)
                .font(dep ? .system(size: 10, weight: .bold, design: .monospaced) : .caption2.weight(.semibold))
                .foregroundStyle(.secondary)
        }
    }

    private var empty: some View {
        VStack(alignment: .leading, spacing: 4) {
            Spacer(minLength: 0)
            Text("No shifts booked")
                .font(.subheadline.weight(.semibold))
            Text("Open VolunTrack to find one")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }
}

/// Home Screen widgets use the app's look: light for Everyday, dark otherwise.
struct ThemeScheme: ViewModifier {
    let theme: String
    func body(content: Content) -> some View {
        content.environment(\.colorScheme, theme == "everyday" ? .light : .dark)
    }
}
