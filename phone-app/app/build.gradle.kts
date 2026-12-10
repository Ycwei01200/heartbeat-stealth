import java.util.Properties

plugins {
    id("com.android.application")
}

// The API key is read from local.properties (git-ignored) or the SMARTSPECTRA_API_KEY
// environment variable, so it never ends up in the public repository.
val localProps = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
val presageApiKey: String =
    localProps.getProperty("presage.apiKey")?.trim().orEmpty()
        .ifEmpty { System.getenv("SMARTSPECTRA_API_KEY").orEmpty() }

android {
    namespace = "com.heartbeatstealth.sensor"
    compileSdk {
        version = release(36) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "com.heartbeatstealth.sensor"
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "0.1"
        buildConfigField("String", "PRESAGE_API_KEY", "\"$presageApiKey\"")
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.8.1")
    implementation("androidx.core:core-ktx:1.18.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.10.0")
    implementation("androidx.camera:camera-view:1.6.0")

    implementation("com.presagetech:smartspectra:3.5.0")
}
