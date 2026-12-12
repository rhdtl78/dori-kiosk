// gomobile bind -target values, e.g. -PtailnetTargets=android/arm64,android/arm.
val tailnetTargets = providers.gradleProperty("tailnetTargets").getOrElse("android/arm64")
val tailnetAbis = tailnetTargets.split(',').flatMap {
    when (it.trim()) {
        "android" -> listOf("armeabi-v7a", "arm64-v8a", "x86", "x86_64")
        "android/arm" -> listOf("armeabi-v7a")
        "android/arm64" -> listOf("arm64-v8a")
        "android/386" -> listOf("x86")
        "android/amd64" -> listOf("x86_64")
        else -> throw GradleException("tailnetTargets: unknown target '$it'")
    }
}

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
        // Control server for the app's own tailnet node, e.g. -PtailnetControlUrl=https://<headscale-host>;
        // without it the app has no tailnet settings and always uses the device's network.
        buildConfigField("String", "TAILNET_CONTROL_URL", "\"${providers.gradleProperty("tailnetControlUrl").getOrElse("")}\"")
        // Device ABIs the node is built for; on any other the app keeps using the device's network.
        buildConfigField("String", "TAILNET_ABIS", "\"${tailnetAbis.joinToString(",")}\"")
    }
    ndkVersion = "28.2.13676358"
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

// The embedded tailnet node is Go (tailnet/), bound into an .aar with gomobile; see tailnet/build-aar.sh.
val tailnetAar = layout.projectDirectory.file("libs/tailnet.aar")
val buildTailnetAar by tasks.registering(Exec::class) {
    val src = rootProject.layout.projectDirectory.dir("tailnet")
    inputs.files(src.asFileTree.matching { include("*.go", "go.mod", "go.sum", "build-aar.sh") })
    inputs.property("targets", tailnetTargets)
    inputs.property("ndk", android.ndkVersion)
    outputs.file(tailnetAar)
    environment("ANDROID_HOME", android.sdkDirectory.path)
    environment("ANDROID_NDK_HOME", android.sdkDirectory.resolve("ndk/${android.ndkVersion}").path)
    environment("TAILNET_TARGETS", tailnetTargets)
    commandLine("sh", src.file("build-aar.sh").asFile.path)
}
tasks.named("preBuild") { dependsOn(buildTailnetAar) }

dependencies {
    implementation(files(tailnetAar))
    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
}
