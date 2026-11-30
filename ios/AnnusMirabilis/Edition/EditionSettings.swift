import SwiftUI
import UIKit
import WebKit

/// The edition's type size for the reader's system text size (Dynamic Type), bead
/// am-app-settings-prepaint-tydj requirement 4. The edition has its own steps
/// (am:settings:v1:typeScale), read from the edition manifest, so the app never keeps a list.
enum EditionTypeSize {
    /// The system's default text size, which is the edition's 100 percent.
    static let reference = UIContentSizeCategory.large

    /// The smallest step at least as large as the system's body text relative to its size at the
    /// default, capped at the largest step: the reader never gets smaller text than they asked
    /// for, as far as the edition's steps go. With the steps 100, 112, 125 and 150 this gives
    /// 100 from extra small to large, 112 at extra large, 125 at extra extra large, and 150 from
    /// extra extra extra large through every accessibility size (EditionSettingsTests).
    static func percent(for category: UIContentSizeCategory, steps: [Int]) -> Int? {
        let sorted = steps.sorted()
        guard let largest = sorted.last else { return nil }
        let wanted = bodySize(category) / bodySize(reference) * 100
        // Half a percent of slack: 19 pt over 17 pt is 111.8 percent, which the 112 step covers.
        return sorted.first { Double($0) >= wanted - 0.5 } ?? largest
    }

    static func bodySize(_ category: UIContentSizeCategory) -> Double {
        let traits = UITraitCollection(preferredContentSizeCategory: category)
        return Double(UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits).pointSize)
    }
}

/// The settings snapshot script (src/platform/app-bridge/settingsSnapshot.ts), verified by its
/// digest, with the JSON of the app's settings in place of its one placeholder. The script keeps
/// only fields and values it knows, whatever this sends.
struct SettingsSnapshot: Sendable {
    struct Values: Encodable, Equatable, Sendable {
        let typeSize: Int?
    }

    let template: String
    let placeholder: String

    /// Nil unless the placeholder occurs exactly once.
    init?(template: String, placeholder: String) {
        guard !placeholder.isEmpty, template.components(separatedBy: placeholder).count == 2 else { return nil }
        self.template = template
        self.placeholder = placeholder
    }

    func source(_ values: Values) -> String? {
        guard let json = try? JSONEncoder().encode(values), let text = String(bytes: json, encoding: .utf8) else {
            return nil
        }
        return template.replacingOccurrences(of: placeholder, with: text)
    }
}

// Each option and label comes from the edition's reading-preferences registry.
private struct ReadingPreference: Decodable, Identifiable {
    struct Option: Decodable {
        let value: String
        let label: String
    }
    let key: String
    let title: String
    let help: String?
    let options: [Option]
    let systemSize: Bool
    let selected: String?
    var id: String { key }
}

@MainActor
struct EditionReadingPreferences: View {
    let session: EditionSession
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reducedMotion
    @State private var rows: [ReadingPreference]?
    @State private var loading = true
    @State private var saving = false
    @State private var failed = false
    @State private var retry = 0

    private struct Request: Equatable {
        let route: String?
        let revision: Int
        let retry: Int
    }

    var body: some View {
        NavigationStack {
            List {
                if let rows {
                    ForEach(rows) { row in
                        Section {
                            Picker(row.title, selection: Binding(
                                get: { row.selected }, set: { change(row, to: $0) })
                            ) {
                                if row.systemSize { Text("Follow system text size").tag(nil as String?) }
                                ForEach(row.options, id: \.value) { option in
                                    Text(option.label).tag(Optional(option.value))
                                }
                            }
                            .pickerStyle(.menu)
                            .accessibilityIdentifier("preference-" + row.key)
                        } footer: {
                            if let help = row.help { Text(help) }
                        }
                        .editionPaperRow()
                    }
                    Section {
                        LabeledContent("Reduce Motion", value: reducedMotion ? "On" : "Off")
                    } footer: {
                        Text("Follows the accessibility setting on this device.")
                    }
                    .editionPaperRow()
                } else if loading {
                    ProgressView("Loading reading preferences")
                } else {
                    Text("Reading preferences could not be opened.")
                    Button("Try again") { retry += 1 }
                }
                if failed { Text("This change could not be saved. Try again.") }
            }
            .disabled(saving)
            .onEditionPaper()
            .navigationTitle("Reading preferences")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .task(id: Request(route: session.bridgeRoute, revision: session.savedDataRevision, retry: retry)) {
                let result = try? await session.webView.callAsyncJavaScript(
                    "return window.__AM_APP__?.readingPreferences?.() ?? null",
                    arguments: [:], in: nil, contentWorld: .page)
                guard !Task.isCancelled else { return }
                if let text = result as? String, text.utf8.count <= 16_384 {
                    rows = try? JSONDecoder().decode([ReadingPreference].self, from: Data(text.utf8))
                } else {
                    rows = nil
                }
                loading = false
            }
        }
        .pausesEditionReader(session)
        .preferredColorScheme(session.pageColorScheme)
        .presentationBackground(Color("LaunchBackground"))
        .pageSizedSheet()
    }

    private func change(_ row: ReadingPreference, to value: String?) {
        guard !saving, value != row.selected else { return }
        saving = true
        Task {
            let payload: [String: Any] = ["key": row.key, "value": value as Any? ?? NSNull()]
            let saved = await session.dispatchToPage("settings.changed", payload)
            failed = !saved
            saving = false
            retry += 1
        }
    }
}
