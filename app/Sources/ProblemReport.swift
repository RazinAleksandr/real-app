// Help → Report a Problem…: GitHub's bug form with the versions filled in. The page builds the address
// (web/src/report-url.js); without it (the server is down, which is a problem to report too) Real fills in its own
// version and macOS. The person reads and submits the form in the browser; Real sends nothing.
import Foundation

enum ProblemReport {
    static let form = "https://github.com/RazinAleksandr/real-app/issues/new?template=bug_report.yml"
    static let support = URL(string: "https://real-agents.dev/support/")!

    /// The page's address when it is the bug form's, else the one Real knows itself.
    static func url(fromPage: String?, version: String = Bundle.main.shortVersion,
                    system: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion) -> URL {
        if let fromPage, fromPage == form || fromPage.hasPrefix(form + "&"), let url = URL(string: fromPage) { return url }
        var parts = URLComponents(string: form)!
        let patch = system.patchVersion > 0 ? ".\(system.patchVersion)" : ""
        parts.queryItems? += [
            URLQueryItem(name: "version", value: "\(version), Mac app"),
            URLQueryItem(name: "system", value: "macOS \(system.majorVersion).\(system.minorVersion)\(patch), arm64"),
        ]
        return parts.url!
    }
}
