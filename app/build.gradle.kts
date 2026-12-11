plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "dev.dori.kiosk"
    compileSdk = 35
    defaultConfig {
        applicationId = "dev.dori.kiosk"
        // -PapplicationIdSuffix=.demo installs a second copy beside the real one, as used to film docs/media.
        applicationIdSuffix = providers.gradleProperty("applicationIdSuffix").orNull
        minSdk = 33
        targetSdk = 33
        versionCode = 1
        versionName = "0.1.0"
        // Feed address is build-time config, e.g. -PfeedUrl=http://<feed-host>:8787/status.json; without it the app
        // shows how to set it instead of polling.
        buildConfigField("String", "FEED_URL", "\"${providers.gradleProperty("feedUrl").getOrElse("")}\"")
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
}
