// Real for Android: the app's screens (Jetpack Compose) on :core, the phone's logic.
import java.util.Properties

plugins {
    id("com.android.application")
    kotlin("plugin.compose")
    kotlin("plugin.serialization")
}

// The file release.sh names (the app id and the signing key, outside the repository) first, then local.properties
// (ignored by git), then gradle.properties: see README.md for the keys.
val local = Properties().apply {
    listOfNotNull(rootProject.file("local.properties"), System.getenv("REAL_ANDROID_RELEASE")?.let { file(it) })
        .filter { it.exists() }.forEach { f -> f.inputStream().use { load(it) } }
}
fun setting(name: String): String? = local.getProperty(name) ?: providers.gradleProperty(name).orNull

android {
    namespace = "local.real.phone"
    // termlib's view asks for the 37.1 SDK
    compileSdk = 37
    compileSdkMinor = 1

    defaultConfig {
        applicationId = setting("real.applicationId")
        minSdk = 26
        targetSdk = 37
        versionCode = setting("real.versionCode")!!.toInt()
        versionName = setting("real.versionName")
        // The pairing link (https://<relay>/#pair=…) opens the app: the relay's assetlinks.json names it.
        // The public relay has two addresses, and both open the app; a relay of your own has the one you set.
        manifestPlaceholders["relayHost"] = setting("real.relayHost") ?: error("real.relayHost is not set")
        manifestPlaceholders["relayHostOld"] = setting(if (local.getProperty("real.relayHost") == null) "real.relayHostOld" else "real.relayHost")!!
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    signingConfigs {
        val store = setting("real.keystore")
        if (store != null) {
            create("release") {
                storeFile = file(store)
                storePassword = setting("real.keystorePassword")
                keyAlias = setting("real.keyAlias")
                keyPassword = setting("real.keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }

    packaging { resources { excludes += setOf("META-INF/versions/9/OSGI-INF/**", "org/bouncycastle/pqc/**", "META-INF/LICENSE*") } }
}

dependencies {
    implementation(project(":core"))
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.core:core-splashscreen:1.2.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-navigation3:2.11.1")
    implementation("androidx.navigation3:navigation3-ui:1.2.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    // the camera and the QR code, without Google Play services
    implementation("androidx.camera:camera-camera2:1.7.0")
    implementation("androidx.camera:camera-lifecycle:1.7.0")
    implementation("androidx.camera:camera-compose:1.7.0")
    implementation("com.google.zxing:core:3.6.0")
    // the chat's terminal: libvterm drawn by Compose
    implementation("org.connectbot:termlib:0.5.1")
}
