// The phone's logic without Android: the encrypted relay session, the computer's API, the order of the lists. The
// Kotlin twin of ios/RealKit; its tests run on the JVM in seconds.
plugins {
    kotlin("jvm")
    kotlin("plugin.serialization")
}

kotlin { compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17 } }
java { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }

dependencies {
    api("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
    api("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("org.bouncycastle:bcprov-jdk18on:1.87")
    testImplementation(kotlin("test"))
}

tasks.test {
    useJUnitPlatform()
    // the vectors every client of the relay runs, and the pairing link of scripts/e2e.mjs
    systemProperty("vectors", rootDir.resolve("../server/test/relay-vectors.json").path)
    System.getenv("E2E_LINK")?.let { systemProperty("e2e.link", it) }
    inputs.file(rootDir.resolve("../server/test/relay-vectors.json"))
    testLogging { events("passed", "failed", "skipped"); showStandardStreams = true }
}
