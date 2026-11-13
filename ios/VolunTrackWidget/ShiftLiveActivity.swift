import ActivityKit
import SwiftUI
import WidgetKit

/// The countdown to your next shift, on the Lock Screen and in the Dynamic Island.
struct ShiftLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ShiftAttributes.self) { context in
            let dep = context.attributes.theme == "departures"
            LockScreenView(context: context)
                .activityBackgroundTint(dep ? Color(hex: "#0E1220") : nil)
                .activitySystemActionForegroundColor(Color(hex: context.attributes.accentHex))
        } dynamicIsland: { context in
            let accent = Color(hex: context.attributes.accentHex)
            let dep = context.attributes.theme == "departures"
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label(dep ? "NEXT DEPARTURE" : "Next shift", systemImage: "hourglass")
                        .font(dep ? .system(size: 12, weight: .bold, design: .monospaced) : .caption.weight(.semibold))
                        .foregroundStyle(accent)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Countdown(state: context.state, size: 22, mono: dep)
                        .foregroundStyle(accent)
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.attributes.name)
                            .font(.headline)
                            .lineLimit(1)
                        Text(subtitle(context))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                Image(systemName: "hourglass")
                    .foregroundStyle(accent)
            } compactTrailing: {
                Countdown(state: context.state, size: 14, mono: dep, compact: true)
                    .frame(maxWidth: 58)
                    .foregroundStyle(accent)
            } minimal: {
                Image(systemName: "hourglass")
                    .foregroundStyle(accent)
            }
            .keylineTint(accent)
        }
    }
}

private func timeRange(_ s: ShiftAttributes.ContentState) -> String {
    let start = s.start.formatted(date: .omitted, time: .shortened)
    let end = s.end.formatted(date: .omitted, time: .shortened)
    return "\(start) – \(end)"
}

private func subtitle(_ context: ActivityViewContext<ShiftAttributes>) -> String {
    [context.attributes.org, timeRange(context.state)].filter { !$0.isEmpty }.joined(separator: " · ")
}

struct LockScreenView: View {
    let context: ActivityViewContext<ShiftAttributes>

    var body: some View {
        let dep = context.attributes.theme == "departures"
        let accent = Color(hex: context.attributes.accentHex)

        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "hourglass")
                    .foregroundStyle(accent)
                Text(dep ? "NEXT DEPARTURE" : "Next shift")
                    .font(dep ? .system(size: 11, weight: .bold, design: .monospaced) : .caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                if context.attributes.previewEnds != nil {
                    Text(context.isStale ? "Preview ended" : "Preview")
                        .font(.caption2.weight(.semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(.quaternary, in: Capsule())
                }
                Spacer()
                Text(timeRange(context.state))
                    .font(dep ? .system(size: 11, design: .monospaced) : .caption)
                    .foregroundStyle(.secondary)
            }
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.attributes.name)
                        .font(.headline)
                        .lineLimit(1)
                    if !context.attributes.org.isEmpty {
                        Text(context.attributes.org)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 12)
                VStack(alignment: .trailing, spacing: 0) {
                    Countdown(state: context.state, size: 30, mono: dep)
                        .foregroundStyle(accent)
                    Text("until it starts")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(16)
        .modifier(DarkIf(on: dep))
    }
}

/// The Departures card is always dark; the others follow the Lock Screen.
struct DarkIf: ViewModifier {
    let on: Bool
    func body(content: Content) -> some View {
        if on {
            content.environment(\.colorScheme, .dark)
        } else {
            content
        }
    }
}

/// Counts down to the start. More than a day out it reads "2 days, 3 hr";
/// in the small Dynamic Island spot it shortens to "2d". Once started: "Now".
struct Countdown: View {
    let state: ShiftAttributes.ContentState
    let size: CGFloat
    let mono: Bool
    var compact: Bool = false

    var body: some View {
        let now = Date()
        let left = state.start.timeIntervalSince(now)
        let font = Font.system(size: size, weight: .bold, design: mono ? .monospaced : .rounded)
        if left <= 0 {
            Text("Now").font(font)
        } else if left > 86400 {
            if compact {
                Text("\(Int(left / 86400))d").font(font)
            } else {
                Text(state.start, style: .relative)
                    .font(font)
                    .multilineTextAlignment(.trailing)
                    .minimumScaleFactor(0.6)
            }
        } else {
            Text(timerInterval: now...state.start, countsDown: true, showsHours: true)
                .font(font)
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
        }
    }
}
