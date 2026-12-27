// Real for Android: one Trusted Web Activity (androidbrowserhelper) that opens the relay's phone web app full screen
// in the phone's Chrome. No code of its own: the manifest says which address, colours, icon and links.
import java.util.Properties

plugins {
    id("com.android.application")
}

// The file release.sh names (the app id and the signing key, outside the repository) first, then local.properties
// (ignored by git), then gradle.properties: see README.md for the keys.
val local = Properties().apply {
    listOfNotNull(rootProject.file("local.properties"), System.getenv("REAL_ANDROID_RELEASE")?.let { file(it) })
        .filter { it.exists() }.forEach { f -> f.inputStream().use { load(it) } }
}
fun setting(name: String): String? = local.getProperty(name) ?: providers.gradleProperty(name).orNull

val relayHost = setting("real.relayHost") ?: error("real.relayHost is not set")

android {
    namespace = "local.real.phone"
    compileSdk = 37

    defaultConfig {
        applicationId = setting("real.applicationId")
        minSdk = 26
        targetSdk = 37
        versionCode = setting("real.versionCode")!!.toInt()
        versionName = setting("real.versionName")
        manifestPlaceholders["relayHost"] = relayHost
        // The site this app speaks for (Digital Asset Links): with the relay's /.well-known/assetlinks.json naming
        // this app, Chrome drops its address bar and the pairing link opens here.
        resValue(
            "string",
            "asset_statements",
            """[{\"relation\":[\"delegate_permission/common.handle_all_urls\"],\"target\":{\"namespace\":\"web\",\"site\":\"https://$relayHost\"}}]""",
        )
    }

    buildFeatures {
        resValues = true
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
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
