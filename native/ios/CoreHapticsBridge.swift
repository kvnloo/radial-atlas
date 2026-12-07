import CoreHaptics
import UIKit
import WebKit

/// Apple Core Haptics bridge matching `radial-atlas/src/ui/haptics.js`
/// (`window.webkit.messageHandlers.haptics.postMessage(event)`).
///
/// Maps structured tactile descriptors (`intensity`, `sharpness`, `composition`, `continuous`)
/// directly onto the iPhone Taptic Engine via `CHHapticEngine`, falling back gracefully to
/// `UISelectionFeedbackGenerator` when Core Haptics is unavailable or reset.
final class CoreHapticsBridge: NSObject, WKScriptMessageHandler {
    private var engine: CHHapticEngine?
    private let fallbackSelection = UISelectionFeedbackGenerator()
    private let supportsHaptics = CHHapticEngine.capabilitiesForHardware().supportsHaptics

    override init() {
        super.init()
        prepareEngine()
    }

    private func prepareEngine() {
        guard supportsHaptics else { return }
        do {
            let eng = try CHHapticEngine()
            eng.playsHapticsOnly = true
            eng.resetHandler = { [weak self] in
                try? self?.engine?.start()
            }
            eng.stoppedHandler = { [weak self] _ in
                self?.engine = nil
            }
            try eng.start()
            engine = eng
        } catch {
            engine = nil
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        play(descriptor: body)
    }

    func play(descriptor: [String: Any], retried: Bool = false) {
        if supportsHaptics && engine == nil { prepareEngine() }
        guard supportsHaptics, let engine else {
            DispatchQueue.main.async { self.fallbackSelection.selectionChanged() }
            return
        }

        let ios = descriptor["ios"] as? [String: Any] ?? [:]
        let baseIntensity = Float((ios["intensity"] as? Double) ?? 0.5).clamped(to: 0.05...1.0)
        let baseSharpness = Float((ios["sharpness"] as? Double) ?? 0.6).clamped(to: 0.05...1.0)
        let isContinuous = (ios["continuous"] as? Bool) ?? false
        let durSec = max(0.04, ((ios["durMs"] as? Double) ?? 140.0) / 1000.0)

        var events: [CHHapticEvent] = []
        if isContinuous {
            let params = [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: baseIntensity),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: baseSharpness),
            ]
            events.append(CHHapticEvent(eventType: .hapticContinuous, parameters: params, relativeTime: 0, duration: durSec))
        } else if let comp = descriptor["composition"] as? [[String: Any]], !comp.isEmpty {
            var cursor: TimeInterval = 0
            for step in comp.prefix(10) {
                let delaySec = max(0, ((step["delayMs"] as? Double) ?? 0) / 1000.0)
                cursor += delaySec
                let scale = Float((step["scale"] as? Double) ?? Double(baseIntensity)).clamped(to: 0.05...1.0)
                let primitive = (step["primitive"] as? String) ?? "CLICK"
                let sharp: Float = switch primitive {
                case "THUD", "QUICK_FALL": max(0.15, baseSharpness * 0.5)
                case "LOW_TICK": baseSharpness * 0.8
                case "TICK", "CLICK": min(1.0, baseSharpness * 1.1)
                default: baseSharpness
                }
                let params = [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: scale),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: sharp),
                ]
                events.append(CHHapticEvent(eventType: .hapticTransient, parameters: params, relativeTime: cursor))
            }
        } else {
            let params = [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: baseIntensity),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: baseSharpness),
            ]
            events.append(CHHapticEvent(eventType: .hapticTransient, parameters: params, relativeTime: 0))
        }

        do {
            let pattern = try CHHapticPattern(events: events, parameters: [])
            let player = try engine.makePlayer(with: pattern)
            try player.start(atTime: CHHapticTimeImmediate)
        } catch {
            self.engine = nil
            if !retried {
                prepareEngine()
                play(descriptor: descriptor, retried: true)
            }
        }
    }
}

private extension Comparable {
    func clamped(to range: ClosedRange<Self>) -> Self {
        min(max(self, range.lowerBound), range.upperBound)
    }
}
