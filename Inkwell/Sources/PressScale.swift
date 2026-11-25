import SwiftUI

/// Pressable things give a little under the finger: a quick, subtle shrink that
/// springs back on release. Quick in (the system answering), a touch slower out.
struct PressScaleStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? Tuning.pressScale : 1)
            .animation(configuration.isPressed ? Tuning.pressDown : Tuning.pressUp,
                       value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == PressScaleStyle {
    static var pressScale: PressScaleStyle { PressScaleStyle() }
}
