plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.dandoev.dandoev_rider"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // Same ID as iOS (com.dandoev.riderapp); the Google Maps key must allow it.
        applicationId = "com.dandoev.riderapp"
        minSdk = maxOf(flutter.minSdkVersion, 24) // Bluetooth LE + camera scanner
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        // Google Maps key: MAPS_API_KEY from the environment (Codemagic "prod" group) or
        // android/local.properties for local builds. Blank = the map shows no tiles.
        val localMapsKey = rootProject.file("local.properties").takeIf { it.exists() }
            ?.readLines()?.firstOrNull { it.startsWith("MAPS_API_KEY=") }?.substringAfter("=")
        manifestPlaceholders["MAPS_API_KEY"] = System.getenv("MAPS_API_KEY") ?: localMapsKey ?: ""
    }

    // Release signing: the DandoEv upload keystore on Codemagic (android_signing: dandoev_upload
    // sets CM_KEYSTORE_*), so every build has the same SHA-1/SHA-256 for Firebase and Google Maps
    // and installs over the last one. Without it (local builds) the debug key is used.
    val ciKeystore = System.getenv("CM_KEYSTORE_PATH")?.takeIf { it.isNotBlank() && file(it).exists() }
    signingConfigs {
        if (ciKeystore != null) {
            create("upload") {
                storeFile = file(ciKeystore)
                storePassword = System.getenv("CM_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("CM_KEY_ALIAS")
                keyPassword = System.getenv("CM_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName(if (ciKeystore != null) "upload" else "debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
