import Foundation

/// Send Feedback…: a letter to the author, opened in the person's own mail app, where they read, change and send it.
/// The app itself sends and collects nothing.
public enum FeedbackMail {
  /// The author's public address, as on the website's Support page (site/build.mjs).
  static let address = "razin.x.aleks@gmail.com"  // privacy-check: allow

  /// The subject, and under an empty place for the words the app's version and iOS.
  public static func url(version: String, system: String) -> URL {
    // everything but plain letters and digits is encoded: a mail app reads "+" and "&" its own way
    func encoded(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "" }
    let body = "\r\n\r\n\r\nReal for iPhone \(version), iOS \(system)"
    return URL(string: "mailto:\(address)?subject=\(encoded("Feedback on Real for iPhone"))&body=\(encoded(body))")!
  }
}
