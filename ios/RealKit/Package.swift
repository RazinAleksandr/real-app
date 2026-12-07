// swift-tools-version: 6.0
// RealKit: the phone side of the Real relay in Swift (Noise NK, the chunked wire format, the relay client) and the
// Mac's API types. The iOS app (ios/Real) is built on it; `swift run realkit-check` checks it on a Mac with only the
// Command Line Tools.
import PackageDescription

let package = Package(
  name: "RealKit",
  platforms: [.iOS("26.0"), .macOS(.v15)],
  products: [.library(name: "RealKit", targets: ["RealKit"])],
  targets: [
    .target(name: "RealKit"),
    .executableTarget(name: "realkit-check", dependencies: ["RealKit"]),
  ]
)
