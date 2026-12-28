import RealKit
import SwiftUI

/// The website's pages the app links to: the privacy policy and support have to open from the app (App Review).
enum Links {
  static let site = URL(string: "https://real-agents.dev/")!
  static let iphone = URL(string: "https://real-agents.dev/iphone/")!
  static let privacy = URL(string: "https://real-agents.dev/privacy/")!
  static let support = URL(string: "https://real-agents.dev/support/")!
  static let source = URL(string: "https://github.com/RazinAleksandr/real-app")!
  static let license = URL(string: "https://github.com/RazinAleksandr/real-app/blob/main/LICENSE")!
}

/// Writes to the author in the person's mail app (Settings and About Real). Without one the support page opens, with the
/// address on it.
struct FeedbackButton: View {
  @Environment(\.openURL) private var openURL

  var body: some View {
    Button("Send Feedback…", systemImage: "envelope") {
      let info = Bundle.main.infoDictionary
      let version = "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
      openURL(FeedbackMail.url(version: version, system: UIDevice.current.systemVersion)) { opened in
        if !opened { openURL(Links.support) }
      }
    }
    .accessibilityHint("Opens your mail app.")
  }
}

/// About Real on its own (the pairing screen's ⓘ); in Settings it is a page.
struct AboutSheet: View {
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      AboutView { dismiss() }
        .toolbar {
          ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
        }
    }
  }
}

/// About Real: the version, the privacy policy, feedback, support, the source code, and the open-source code inside the app.
struct AboutView: View {
  /// Closes the window it is in, for the tour and the checklist under it.
  let close: () -> Void
  @Environment(AppModel.self) private var model
  @Environment(GettingStarted.self) private var tour

  private var version: String {
    let info = Bundle.main.infoDictionary
    let v = info?["CFBundleShortVersionString"] as? String ?? "?"
    let b = info?["CFBundleVersion"] as? String ?? "?"
    return "Version \(v) (\(b))"
  }

  var body: some View {
    List {
      Section {
        VStack(spacing: 10) {
          Image("Mark")
            .resizable()
            .frame(width: 72, height: 72)
            .clipShape(.rect(cornerRadius: 16, style: .continuous))
            .accessibilityHidden(true)
          Text("Real").font(.title2.weight(.bold))
          Text(version)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
          Text("Your Mac’s Spaces, chats and AJournal on your iPhone. It works with Real on your Mac, through an end-to-end encrypted relay. No account, and nothing is collected.")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .listRowBackground(Color.clear)
      }
      if model.hasMachines {  // the steps are about a paired Mac (or the demo)
        Section("Getting Started") {
          Button("Take the Tour", systemImage: "scope") {
            model.tab = .spaces
            tour.take()
            close()
          }
          Button("Show Checklist", systemImage: "checklist") {
            tour.showList()
            close()
          }
        }
      }
      Section {
        NavigationLink { ConsentSettings() } label: {
          LabeledContent {
            Text(AIConsent.shared.allowed ? "Allowed" : "Not Allowed")
          } label: {
            Label("AI Services", systemImage: "sparkles")
          }
        }
        .accessibilityIdentifier("ai-services")
        Link(destination: Links.privacy) { Label("Privacy Policy", systemImage: "hand.raised") }
        FeedbackButton()
        Link(destination: Links.support) { Label("Support", systemImage: "questionmark.circle") }
        Link(destination: Links.site) { Label("Real for Mac", systemImage: "laptopcomputer") }
        Link(destination: Links.source) { Label("Source Code", systemImage: "chevron.left.forwardslash.chevron.right") }
      }
      Section("Open Source") {
        NavigationLink("SwiftTerm") { License(name: "SwiftTerm", text: Self.swiftTerm) }
        Link(destination: Links.license) { Label("Real · MIT License", systemImage: "doc.text") }
      }
    }
    .navigationTitle("About")
    .navigationBarTitleDisplayMode(.inline)
  }

  private struct License: View {
    let name: String
    let text: String

    var body: some View {
      ScrollView {
        Text(text)
          .font(.footnote.monospaced())
          .textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding()
      }
      .navigationTitle(name)
      .navigationBarTitleDisplayMode(.inline)
    }
  }

  private static let mit = """
    Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated \
    documentation files (the "Software"), to deal in the Software without restriction, including without limitation \
    the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to \
    permit persons to whom the Software is furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all copies or substantial portions of \
    the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO \
    THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE \
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF \
    CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS \
    IN THE SOFTWARE.
    """

  /// SwiftTerm's LICENSE (MIT), github.com/migueldeicaza/SwiftTerm: the chat's terminal view.
  static let swiftTerm = """
    The terminal view: SwiftTerm, github.com/migueldeicaza/SwiftTerm

    Copyright (c) 2019-2022 Miguel de Icaza (https://github.com/migueldeicaza)
    Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
    Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
    Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)

    """ + mit
}
