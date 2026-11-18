// swift-tools-version:5.9
// problem P-170 / task 8-6e-1: targets/_shared の Swift を XCTest で動かすための
// リポジトリ内 Swift Package。ios/ とは独立しており、npx expo prebuild / run:ios の
// 影響を受けない。Sources/GokakuSharedCore の .swift ファイルはシンボリックリンクで
// targets/_shared を直接指しており、コピーではない(実体は1か所)。
// ActivityKit を使う StudyAttributes・StudyLiveActivityIntent・StudySyncAccountOperations は
// macOS でビルドできないため、このパッケージには取り込まない(8-6e の検証結果)。
import PackageDescription

let package = Package(
    name: "GokakuSharedTests",
    platforms: [.macOS(.v13)],
    targets: [
        .target(
            name: "GokakuSharedCore",
            path: "Sources/GokakuSharedCore"
        ),
        .testTarget(
            name: "GokakuSharedCoreTests",
            dependencies: ["GokakuSharedCore"],
            path: "Tests/GokakuSharedCoreTests"
        ),
    ]
)
