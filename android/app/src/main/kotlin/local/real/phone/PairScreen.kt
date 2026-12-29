// The first start: scan the QR code the computer shows, paste its link, or try the demo (ios/Real/PairView.swift).
package local.real.phone

import android.Manifest
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.camera.compose.CameraXViewfinder
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.SurfaceRequest
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.util.concurrent.Executors
import kotlinx.coroutines.awaitCancellation
import realkit.Offer

object Links {
    const val SITE = "https://real-agents.dev/"
    const val PRIVACY = "https://real-agents.dev/privacy/"
    const val SUPPORT = "https://real-agents.dev/support/"
    const val SOURCE = "https://github.com/RazinAleksandr/real-app"
    const val LICENSE = "https://github.com/RazinAleksandr/real-app/blob/main/LICENSE"
}

/** `onClose`: Add Computer…, one more computer (also Real on a server, whose `orbit pair` prints the code and its link). */
@Composable
fun PairScreen(linked: Boolean = false, onClose: (() -> Unit)? = null) {
    val adding = onClose != null
    var about by rememberSaveable { mutableStateOf(false) }
    val model = LocalModel.current
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    val haptic = LocalHapticFeedback.current
    var scanning by remember { mutableStateOf(false) }
    var badCode by remember { mutableStateOf(false) }
    var cameraOff by remember { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(RequestPermission()) { if (it) scanning = true else cameraOff = true }
    val scan = {
        val given = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        when {
            !context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) -> cameraOff = true
            given -> scanning = true
            else -> permission.launch(Manifest.permission.CAMERA)
        }
    }
    val use = { text: String ->
        val offer = Offer.parse(text)
        badCode = offer == null
        offer?.let(model::pair)
    }
    // after the update from the web version: straight to the camera, once
    LaunchedEffect(Unit) { if (model.movedFromWeb && !model.pairing && !linked) scan() }
    val error = if (badCode) "That isn’t a Real pairing code." else model.pairError
    LaunchedEffect(error) { if (error != null) haptic.performHapticFeedback(HapticFeedbackType.Reject) }

    val p = palette
    BoxWithConstraints(
        Modifier.fillMaxSize().background(p.page).drawBehind {
            drawRect(Brush.radialGradient(listOf(p.accent.copy(alpha = 0.22f), Color.Transparent), Offset(size.width / 2, size.height * 0.28f), 360.dp.toPx()))
        }.safeDrawingPadding(),
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(horizontal = 28.dp, vertical = 16.dp),
            Arrangement.SpaceBetween, Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.size(24.dp))
            Column(Modifier.widthIn(max = 460.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Mark()
                Words(if (adding) "Add a Computer" else "Pair with your computer", Type.largeTitle, Modifier.padding(top = 28.dp).semantics { heading() }, align = TextAlign.Center)
                val how = if (model.movedFromWeb) "Real is a new app now, so pair this phone once more. " else ""
                Words(
                    buildAnnotatedString {
                        append(if (adding) "On a Mac or a PC: " else how + "On your computer: ")
                        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("+ → Connect iPhone…") }
                        if (adding) {
                            append(" On a server: run ")
                            withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("orbit pair") }
                            append(" there. Scan the code, or copy the link under it and tap Paste Link.")
                        } else append(", then scan the code.")
                    },
                    Type.body.copy(textAlign = TextAlign.Center), Modifier.padding(top = 10.dp), p.secondary,
                )
                if (!adding) Words(
                    buildAnnotatedString { append("No Real on your computer yet? It’s free: "); withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("Get Real") } },
                    Type.note.copy(textAlign = TextAlign.Center), Modifier.clickable(role = Role.Button) { uri.openUri(Links.SITE) }.padding(14.dp), p.link,
                )
            }
            Column(Modifier.widthIn(max = 460.dp).fillMaxWidth().padding(top = 24.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
                if (model.pairing) {
                    Row(Modifier.heightIn(min = 56.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(20.dp), p.secondary, 2.dp)
                        Words(if (adding) "Pairing…" else "Pairing with your computer…", Type.body, color = p.secondary)
                    }
                } else {
                    if (error != null) Words(error, Type.sub, Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, p.failed, align = TextAlign.Center)
                    MainButton("Scan QR Code", Modifier.fillMaxWidth(), Icons.qr, onClick = scan)
                    MainButton("Paste Link", icon = Icons.paste, quiet = true) {
                        val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
                        use(clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty())
                    }
                    if (!adding) Words(
                        "Try the Demo", Type.sub.copy(fontWeight = FontWeight.SemiBold),
                        Modifier.clip(CircleShape).clickable(onClickLabel = "Open sample Spaces, chats and notes. Nothing is sent anywhere.", role = Role.Button) { model.startDemo() }.padding(horizontal = 24.dp, vertical = 14.dp), p.link,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Glyph(Icons.lock, 15.dp)
                    Words("End-to-end encrypted", Type.note, color = p.secondary)
                }
            }
        }
        if (adding) IconButton(Icons.close, "Close", Modifier.align(Alignment.TopStart).padding(4.dp), onClick = onClose)
        else IconButton(Icons.info, "About Real", Modifier.align(Alignment.TopEnd).padding(4.dp)) { about = true }
    }
    if (about) AboutBeforePairing { about = false }
    if (scanning) Scanner(model.movedFromWeb, onClose = { scanning = false }) { code -> scanning = false; haptic.performHapticFeedback(HapticFeedbackType.Confirm); use(code) }
    if (cameraOff) AlertDialog(
        { cameraOff = false },
        { TextButton({ cameraOff = false; context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))) }) { Words("Open Settings", Type.headline, color = p.link) } },
        dismissButton = { TextButton({ cameraOff = false }) { Words("Cancel", Type.headline, color = p.link) } },
        title = { Words("Camera access is off", Type.title) },
        text = { Words("Allow the camera for Real in Settings to scan the code. Or copy the pairing link (on your computer: + → Connect iPhone…, the copy button) and tap Paste Link.", Type.sub) },
        containerColor = p.menu,
    )
}

/** The app's mark, as on its icon. */
@Composable
fun Mark(size: Dp = 96.dp) = Box(Modifier.size(size).clip(RoundedCornerShape(size * 0.23f))) {
    // the icon's layers are 108 of which 72 show
    Box(Modifier.matchParentSize()) {
        Image(painterResource(R.drawable.ic_launcher_background), null, Modifier.requiredSize(size * 1.5f).align(Alignment.Center))
        Image(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.requiredSize(size * 1.5f).align(Alignment.Center))
    }
}

/** The camera, full screen, with a hint; a QR code with a Real pairing link closes it. */
@Composable
private fun Scanner(moved: Boolean, onClose: () -> Unit, onCode: (String) -> Unit) {
    BackHandler(onBack = onClose)
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val found by rememberUpdatedState(onCode)
    var surface by remember { mutableStateOf<SurfaceRequest?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(owner) {
        val reading = Executors.newSingleThreadExecutor()
        var camera: ProcessCameraProvider? = null
        try {
            val preview = Preview.Builder().build().apply { setSurfaceProvider { surface = it } }
            val frames = ImageAnalysis.Builder().build()
            var done = false
            frames.setAnalyzer(reading) { image ->
                val code = image.use(::readCode)
                if (code != null && Offer.parse(code) != null) androidx.core.content.ContextCompat.getMainExecutor(context).execute { if (!done) { done = true; found(code) } }
            }
            camera = ProcessCameraProvider.awaitInstance(context)
            camera.unbindAll()
            camera.bindToLifecycle(owner, if (camera.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA else CameraSelector.DEFAULT_FRONT_CAMERA, preview, frames)
            awaitCancellation()
        } catch (e: IllegalArgumentException) {
            failed = true
        } finally {
            camera?.unbindAll()
            reading.shutdown()
        }
    }
    Box(Modifier.fillMaxSize().background(Color.Black).clickable(null, null) {}) {
        surface?.let { CameraXViewfinder(it, Modifier.fillMaxSize()) }
        Box(Modifier.fillMaxSize().safeDrawingPadding().padding(16.dp)) {
            if (failed) Words("The camera is not available. Copy the pairing link and tap Paste Link.", Type.body, Modifier.align(Alignment.Center), Color.White, align = TextAlign.Center)
            IconButton(Icons.close, "Close", Modifier.align(Alignment.TopEnd).background(Color.Black.copy(alpha = 0.55f), CircleShape), tint = Color.White, onClick = onClose)
            Words(
                (if (moved) "Real is a new app now: pair this phone once more. " else "") + "Point at the code: + → Connect iPhone… on your computer, or orbit pair",
                Type.sub.copy(fontWeight = FontWeight.Medium),
                Modifier.align(Alignment.BottomCenter).widthIn(max = 420.dp).background(Color.Black.copy(alpha = 0.65f), RoundedCornerShape(24.dp)).padding(horizontal = 18.dp, vertical = 12.dp),
                Color.White, align = TextAlign.Center,
            )
        }
    }
}

private val reader = MultiFormatReader().apply { setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE), DecodeHintType.ALSO_INVERTED to true)) }

/** The text of a QR code in a camera frame: its brightness plane is all a code needs. */
private fun readCode(image: ImageProxy): String? {
    val plane = image.planes[0]
    val bytes = ByteArray(plane.buffer.remaining()).also { plane.buffer.get(it) }
    if (bytes.size < plane.rowStride * (image.height - 1) + image.width) return null
    // the last row may come without its padding
    val data = if (bytes.size < plane.rowStride * image.height) bytes.copyOf(plane.rowStride * image.height) else bytes
    val source = PlanarYUVLuminanceSource(data, plane.rowStride, image.height, 0, 0, image.width, image.height, false)
    return runCatching { reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text }.getOrNull().also { reader.reset() }
}
