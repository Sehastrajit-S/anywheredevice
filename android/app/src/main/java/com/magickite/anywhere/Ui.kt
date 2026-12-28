package com.magickite.anywhere

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import java.io.File
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Notes
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.EditNote
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberDrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

@Composable
fun App(vm: AppModel) {
    if (!vm.signedIn) SetupScreen(vm) else Main(vm)
}

// ---------- Sign in ----------

@Composable
private fun SetupScreen(vm: AppModel) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var server by rememberSaveable { mutableStateOf(vm.server) }
    var token by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var working by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().background(p.bg).statusBarsPadding().navigationBarsPadding().imePadding().padding(28.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text("Anywhere", fontFamily = FontFamily.Serif, fontSize = 34.sp, color = p.text)
        Spacer(Modifier.size(8.dp))
        Text("Continue your Claude Code chats from your server, wherever you are.", color = p.muted, fontSize = 15.sp)
        Spacer(Modifier.size(28.dp))
        OutlinedTextField(server, { server = it }, label = { Text("Server") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.size(12.dp))
        OutlinedTextField(
            token, { token = it }, label = { Text("Token") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.size(8.dp))
        Text(
            "The AnywhereDevice web token. On the server: cat ~/work/apps/anywheredevice/.web-token",
            color = p.muted, fontSize = 13.sp,
        )
        error?.let { Spacer(Modifier.size(12.dp)); Text(it, color = p.danger, fontSize = 14.sp) }
        Spacer(Modifier.size(20.dp))
        Button(
            onClick = {
                working = true; error = null
                scope.launch { error = vm.signIn(server, token); working = false }
            },
            enabled = !working && token.isNotBlank() && server.isNotBlank(),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = p.onAccent),
            shape = RoundedCornerShape(12.dp),
        ) { Text(if (working) "Connecting…" else "Connect") }
    }
}

// ---------- Main: drawer + chat ----------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Main(vm: AppModel) {
    val p = LocalPalette.current
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    var folder by rememberSaveable { mutableStateOf<String?>(null) }
    var pickFolder by remember { mutableStateOf(false) }
    var confirmFork by remember { mutableStateOf<String?>(null) }   // text waiting for "copy or continue?"
    var draft by rememberSaveable { mutableStateOf("") }
    val context = LocalContext.current
    var viewing by remember { mutableStateOf<Attachment?>(null) }
    var notifySettings by remember { mutableStateOf(false) }

    val pickMedia = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { vm.attach(it) }
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { vm.attach(it) }
    var cameraUri by rememberSaveable { mutableStateOf<Uri?>(null) }
    val takePhoto = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        cameraUri?.let { if (ok) vm.attach(listOf(it)) }
    }
    fun openCamera() {
        val dir = File(context.cacheDir, "camera").apply { mkdirs() }
        dir.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 86_400_000 }?.forEach { it.delete() }
        val f = File(dir, "photo-${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", f)
        cameraUri = uri
        runCatching { takePhoto.launch(uri) }
    }

    // Ask once for permission to notify (Android 13+); the setting can be changed later in the drawer.
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { Notifier.sync(context) }
    LaunchedEffect(Unit) {
        val pr = Notifier.prefs(context)
        if (Build.VERSION.SDK_INT >= 33 && !Notifier.canNotify(context) && !pr.getBoolean("asked", false)) {
            pr.edit().putBoolean("asked", true).apply()
            askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    LaunchedEffect(vm.chat?.id) { Notifier.visibleChat = vm.chat?.id }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        vm.checkUpdate()
        vm.refreshSessions()
        if (!vm.busy) vm.reload()
    }
    BackHandler(drawer.isOpen) { scope.launch { drawer.close() } }
    BackHandler(!drawer.isOpen && vm.chat != null && !vm.busy) { vm.closeChat() }

    val startFolder = folder ?: vm.recentFolders().firstOrNull()

    ModalNavigationDrawer(
        drawerState = drawer,
        drawerContent = {
            Drawer(vm, onPick = { s -> vm.open(s); scope.launch { drawer.close() } },
                onNew = { vm.closeChat(); scope.launch { drawer.close() } },
                onNotifications = { notifySettings = true; scope.launch { drawer.close() } })
        },
    ) {
        Scaffold(
            containerColor = p.bg,
            topBar = {
                CenterAlignedTopAppBar(
                    colors = TopAppBarDefaults.centerAlignedTopAppBarColors(containerColor = p.bg, titleContentColor = p.text),
                    navigationIcon = {
                        IconButton({ vm.refreshSessions(); scope.launch { drawer.open() } }) {
                            Icon(Icons.Default.Menu, "Chats", tint = p.text)
                        }
                    },
                    title = {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(vm.chat?.title ?: "Anywhere", maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 16.sp,
                                fontWeight = FontWeight.Medium)
                            vm.chat?.let { Text(shortDir(it.cwd), maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 12.sp, color = p.muted) }
                        }
                    },
                    actions = {
                        if (vm.chat?.id != null && !vm.busy) IconButton({ vm.reload() }) { Icon(Icons.Default.Refresh, "Reload", tint = p.muted) }
                        IconButton({ vm.closeChat() }, enabled = !vm.busy) { Icon(Icons.Default.EditNote, "New chat", tint = p.text) }
                    },
                )
            },
        ) { pad ->
            Column(Modifier.fillMaxSize().padding(pad).imePadding()) {
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    if (vm.chat == null) Home(vm) else Conversation(vm) { viewing = it }
                }
                if (vm.chat == null) {
                    FolderChip(startFolder) { pickFolder = true }
                }
                vm.uploadStatus?.let {
                    Text(it, color = p.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 6.dp))
                }
                if (vm.pending.isNotEmpty()) PendingRow(vm) { viewing = it }
                Composer(
                    text = draft,
                    onText = { draft = it },
                    busy = vm.busy,
                    hasFiles = vm.pending.isNotEmpty(),
                    onPhotos = { pickMedia.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    onCamera = ::openCamera,
                    onFiles = { pickFiles.launch(arrayOf("*/*")) },
                    placeholder = if (vm.chat == null) "How can I help?" else "Reply…",
                    onStop = vm::stop,
                    onSend = { text ->
                        val c = vm.chat
                        when {
                            c == null -> {
                                val f = startFolder
                                if (f == null) { pickFolder = true; false } else { vm.newChat(f); vm.send(text); true }
                            }
                            c.active -> { confirmFork = text; false }
                            else -> { vm.send(text); true }
                        }
                    },
                )
            }
        }
    }

    viewing?.let { ImageViewer(vm, it) { viewing = null } }
    if (notifySettings) NotifyDialog(vm) { notifySettings = false }
    if (pickFolder) FolderDialog(vm.recentFolders(), startFolder, onDismiss = { pickFolder = false }) {
        folder = it; pickFolder = false
    }
    confirmFork?.let { text ->
        AlertDialog(
            onDismissRequest = { confirmFork = null },
            title = { Text("This chat is open elsewhere") },
            text = {
                Text("It's open in the desktop app or a terminal, or changed in the last 2 minutes. Two places writing to one chat mix up its history. Continue a copy instead?")
            },
            containerColor = LocalPalette.current.bg,
            confirmButton = { TextButton({ vm.send(text, fork = true); confirmFork = null; draft = "" }) { Text("Continue a copy") } },
            dismissButton = {
                Row {
                    TextButton({ confirmFork = null }) { Text("Cancel") }
                    TextButton({ vm.send(text); confirmFork = null; draft = "" }) { Text("Continue anyway") }
                }
            },
        )
    }
}

@Composable
private fun Home(vm: AppModel) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxSize().padding(28.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        KiteMark()
        Spacer(Modifier.size(16.dp))
        Text(greeting(), fontFamily = FontFamily.Serif, fontSize = 28.sp, color = p.text)
        Spacer(Modifier.size(8.dp))
        Text(
            if (vm.sessions.isEmpty()) "Start a new chat below." else "Start a new chat below, or open one from the menu.",
            color = p.muted, fontSize = 14.sp,
        )
        vm.sessionsError?.let { Spacer(Modifier.size(12.dp)); Text(it, color = p.danger, fontSize = 14.sp) }
        vm.release?.takeIf { it.newer }?.let { r ->
            val ctx = LocalContext.current
            Spacer(Modifier.size(16.dp))
            Text("Update available: ${r.name}. Tap to install.", color = p.accent, fontSize = 14.sp,
                modifier = Modifier.clip(RoundedCornerShape(10.dp)).clickable {
                    ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(r.url)))
                }.padding(10.dp))
        }
    }
}

@Composable
private fun KiteMark() {
    val p = LocalPalette.current
    Box(Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(p.accent), contentAlignment = Alignment.Center) {
        Text("◆", color = p.onAccent, fontSize = 20.sp)
    }
}

private fun greeting(): String {
    val h = java.time.LocalTime.now().hour
    return when (h) { in 5..11 -> "Good morning"; in 12..16 -> "Good afternoon"; in 17..21 -> "Good evening"; else -> "Up late?" }
}

// ---------- Conversation ----------

@Composable
private fun Conversation(vm: AppModel, onView: (Attachment) -> Unit) {
    val p = LocalPalette.current
    val list = rememberLazyListState()
    val count = vm.messages.size + (if (vm.busy) 1 else 0)
    // Stay at the bottom, like a chat app: the end of the last message, not its start (the offset is clamped).
    LaunchedEffect(count, vm.liveText.length / 200, vm.loading) {
        if (count > 0) list.scrollToItem(count - 1, Int.MAX_VALUE / 2)
    }
    if (vm.loading && vm.messages.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = p.accent) }
        return
    }
    SelectionContainer {
        LazyColumn(state = list, contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(18.dp),
            modifier = Modifier.fillMaxSize()) {
            items(vm.messages) { m ->
                when (m) {
                    is Msg.User -> UserBubble(vm, m, onView)
                    is Msg.Assistant -> AssistantMessage(m.blocks)
                    is Msg.Problem -> Text(m.text, color = p.danger, fontSize = 14.sp,
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(p.danger.copy(alpha = 0.08f)).padding(12.dp))
                }
            }
            if (vm.busy) item {
                if (vm.liveText.isNotBlank()) Markdown(vm.liveText) else Thinking()
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun UserBubble(vm: AppModel, m: Msg.User, onView: (Attachment) -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (m.files.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.widthIn(max = 320.dp)) {
                for (f in m.files) if (f.isImage) Thumb(vm, f, 96, onClick = { onView(f) }) else FileChip(f.name)
            }
        }
        if (m.text.isNotBlank()) Text(
            m.text, color = p.text, fontSize = 15.sp, lineHeight = 22.sp,
            modifier = Modifier.widthIn(max = 320.dp).clip(RoundedCornerShape(18.dp)).background(p.surface).padding(horizontal = 14.dp, vertical = 10.dp),
        )
    }
}

// ---------- Attachments ----------

@Composable
private fun Thumb(vm: AppModel, a: Attachment, sizeDp: Int, onClick: () -> Unit) {
    val p = LocalPalette.current
    val bmp by produceState<android.graphics.Bitmap?>(null, a) { value = vm.thumbnail(a) }
    Box(Modifier.size(sizeDp.dp).clip(RoundedCornerShape(12.dp)).background(p.surface2).clickable(onClick = onClick),
        contentAlignment = Alignment.Center) {
        val b = bmp
        if (b != null) Image(b.asImageBitmap(), a.name, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        else Icon(Icons.Default.Image, a.name, tint = p.muted, modifier = Modifier.size(24.dp))
    }
}

@Composable
private fun FileChip(name: String, onRemove: (() -> Unit)? = null) {
    val p = LocalPalette.current
    Row(
        Modifier.clip(RoundedCornerShape(12.dp)).background(p.surface2).padding(start = 10.dp, end = if (onRemove != null) 4.dp else 10.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Default.Description, null, tint = p.muted, modifier = Modifier.size(16.dp))
        Spacer(Modifier.size(6.dp))
        Text(name, color = p.text, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 180.dp))
        if (onRemove != null) Box(Modifier.padding(start = 4.dp).size(22.dp).clip(CircleShape).clickable(onClick = onRemove), contentAlignment = Alignment.Center) {
            Icon(Icons.Default.Close, "Remove", tint = p.muted, modifier = Modifier.size(14.dp))
        }
    }
}

/** Files picked for the next message, above the composer. */
@Composable
private fun PendingRow(vm: AppModel, onView: (Attachment) -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        for (f in vm.pending.toList()) {
            if (f.att.isImage) Box {
                Thumb(vm, f.att, 64, onClick = { onView(f.att) })
                Box(Modifier.align(Alignment.TopEnd).padding(3.dp).size(20.dp).clip(CircleShape).background(p.text.copy(alpha = 0.7f))
                    .clickable(enabled = !vm.busy) { vm.unattach(f) }, contentAlignment = Alignment.Center) {
                    Icon(Icons.Default.Close, "Remove", tint = p.bg, modifier = Modifier.size(13.dp))
                }
            } else FileChip(f.att.name) { if (!vm.busy) vm.unattach(f) }
        }
    }
}

@Composable
private fun ImageViewer(vm: AppModel, a: Attachment, onClose: () -> Unit) {
    val bmp by produceState<android.graphics.Bitmap?>(null, a) { value = vm.fullImage(a) }
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color.Black).clickable(onClick = onClose), contentAlignment = Alignment.Center) {
            val b = bmp
            if (b != null) Image(b.asImageBitmap(), a.name, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
            else CircularProgressIndicator(color = androidx.compose.ui.graphics.Color.White)
            Text(a.name, color = androidx.compose.ui.graphics.Color.White, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(16.dp))
        }
    }
}

// ---------- Notification settings ----------

@SuppressLint("BatteryLife")
@Composable
private fun NotifyDialog(vm: AppModel, onDismiss: () -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { tick++ }
    var enabled by remember { mutableStateOf(Notifier.enabled(ctx)) }
    var app by remember { mutableStateOf(Notifier.appChats(ctx)) }
    var others by remember { mutableStateOf(Notifier.otherSessions(ctx)) }
    var result by remember { mutableStateOf<String?>(null) }
    val canNotify = remember(tick) { Notifier.canNotify(ctx) }
    val unrestricted = remember(tick) { Notifier.unrestricted(ctx) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { tick++; Notifier.sync(ctx) }
    val sw = SwitchDefaults.colors(checkedTrackColor = p.accent, checkedThumbColor = p.onAccent)
    @Composable fun row(title: String, sub: String, on: Boolean, enabledRow: Boolean = true, set: (Boolean) -> Unit) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().alpha(if (enabledRow) 1f else 0.5f)) {
            Column(Modifier.weight(1f)) {
                Text(title, color = p.text, fontSize = 15.sp)
                Text(sub, color = p.muted, fontSize = 12.sp)
            }
            Switch(on, set, enabled = enabledRow, colors = sw)
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = p.bg,
        title = { Text("Notifications") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                row("Notify me", "When Claude is done, or asks you something", enabled) { enabled = it; Notifier.set(ctx, "enabled", it) }
                row("Chats from this phone", "Replies to what you sent here, also with the app closed", app, enabled) { app = it; Notifier.set(ctx, "app", it) }
                row("Desktop and terminal", "Sessions in the Claude desktop app or a terminal on the server", others, enabled) { others = it; Notifier.set(ctx, "others", it) }
                if (enabled && !canNotify) Column {
                    Text("Notifications are blocked for Anywhere.", color = p.danger, fontSize = 13.sp)
                    TextButton({
                        if (Build.VERSION.SDK_INT >= 33) ask.launch(Manifest.permission.POST_NOTIFICATIONS)
                        else ctx.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName))
                    }) { Text("Allow notifications", color = p.accent) }
                }
                if (enabled && !unrestricted) Column {
                    Text("Android may pause Anywhere in the background, and notifications would come late.", color = p.muted, fontSize = 13.sp)
                    TextButton({
                        val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.packageName))
                        runCatching { ctx.startActivity(i) }.onFailure { ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
                    }) { Text("Allow background use", color = p.accent) }
                }
                if (enabled) Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton({ scope.launch { result = "Sending…"; result = vm.testNotification() } }) { Text("Send a test", color = p.accent) }
                    result?.let { Text(it, color = p.muted, fontSize = 12.sp) }
                }
            }
        },
        confirmButton = { TextButton(onDismiss) { Text("Done", color = p.accent) } },
    )
}

@Composable
private fun AssistantMessage(blocks: List<Block>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (b in blocks) when (b) {
            is Block.Text -> Markdown(b.text)
            is Block.Tool -> ToolRow(b)
        }
    }
}

private fun toolIcon(name: String): ImageVector = when (name) {
    "Bash" -> Icons.Default.Terminal
    "Read" -> Icons.Default.Description
    "Edit", "Write", "NotebookEdit" -> Icons.Default.Edit
    "Grep", "Glob" -> Icons.Default.Search
    "WebFetch", "WebSearch" -> Icons.Default.Language
    "TodoWrite" -> Icons.AutoMirrored.Filled.Notes
    else -> Icons.Default.Build
}

private fun toolVerb(name: String): String = when (name) {
    "Bash" -> "Ran"; "Read" -> "Read"; "Edit" -> "Edited"; "Write" -> "Wrote"; "Grep", "Glob" -> "Searched"
    "WebFetch" -> "Fetched"; "WebSearch" -> "Searched the web"; "TodoWrite" -> "Updated the task list"
    else -> name.removePrefix("mcp__").replace("__", " · ")
}

@Composable
private fun ToolRow(t: Block.Tool) {
    val p = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).border(1.dp, p.line, RoundedCornerShape(10.dp))) {
        Row(
            Modifier.fillMaxWidth().clickable { open = !open }.padding(horizontal = 12.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(toolIcon(t.name), null, tint = if (t.isError) p.danger else p.muted, modifier = Modifier.size(16.dp))
            Spacer(Modifier.size(8.dp))
            Text(
                buildString { append(toolVerb(t.name)); if (t.summary.isNotBlank() && t.summary != t.name) append("  ").append(t.summary) },
                color = p.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            if (t.result == null) CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.5.dp, color = p.muted)
            else Icon(if (open) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null, tint = p.muted, modifier = Modifier.size(18.dp))
        }
        if (open) {
            HorizontalDivider(color = p.line)
            val input = t.input["command"] ?: t.input.entries.joinToString("\n") { "${it.key}: ${it.value}" }
            Column(Modifier.fillMaxWidth().background(p.surface2).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Mono(input, p.text)
                t.result?.takeIf { it.isNotBlank() }?.let { Mono(it, if (t.isError) p.danger else p.muted) }
            }
        }
    }
}

@Composable
private fun Mono(text: String, color: androidx.compose.ui.graphics.Color) {
    Text(text, fontFamily = FontFamily.Monospace, fontSize = 12.sp, lineHeight = 17.sp, color = color, softWrap = false,
        modifier = Modifier.horizontalScroll(rememberScrollState()))
}

@Composable
private fun Thinking() {
    val p = LocalPalette.current
    val t = rememberInfiniteTransition(label = "thinking")
    val a by t.animateFloat(0.3f, 1f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "alpha")
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("◆", color = p.accent, fontSize = 16.sp, modifier = Modifier.alpha(a))
        Spacer(Modifier.size(8.dp))
        Text("Working…", color = p.muted, fontSize = 14.sp)
    }
}

// ---------- Composer ----------

@Composable
private fun Composer(
    text: String, onText: (String) -> Unit, busy: Boolean, hasFiles: Boolean, onPhotos: () -> Unit, onCamera: () -> Unit, onFiles: () -> Unit,
    placeholder: String, onStop: () -> Unit, onSend: (String) -> Boolean,
) {
    val p = LocalPalette.current
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 10.dp).navigationBarsPadding()
            .clip(RoundedCornerShape(24.dp)).background(p.surface).border(1.dp, p.line, RoundedCornerShape(24.dp))
            .padding(start = 4.dp, end = 8.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        Box(Modifier.padding(bottom = 6.dp)) {
            IconButton({ menu = true }, enabled = !busy, modifier = Modifier.size(36.dp)) {
                Icon(Icons.Default.Add, "Attach", tint = if (busy) p.line else p.muted)
            }
            DropdownMenu(menu, { menu = false }, containerColor = p.bg) {
                DropdownMenuItem({ Text("Photos") }, { menu = false; onPhotos() }, leadingIcon = { Icon(Icons.Default.PhotoLibrary, null, tint = p.muted) })
                DropdownMenuItem({ Text("Camera") }, { menu = false; onCamera() }, leadingIcon = { Icon(Icons.Default.PhotoCamera, null, tint = p.muted) })
                DropdownMenuItem({ Text("Files") }, { menu = false; onFiles() }, leadingIcon = { Icon(Icons.Default.AttachFile, null, tint = p.muted) })
            }
        }
        TextField(
            value = text, onValueChange = onText,
            placeholder = { Text(placeholder, color = p.muted) },
            modifier = Modifier.weight(1f).heightIn(min = 48.dp, max = 180.dp),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = p.surface, unfocusedContainerColor = p.surface, disabledContainerColor = p.surface,
                focusedIndicatorColor = p.surface, unfocusedIndicatorColor = p.surface, cursorColor = p.accent,
                focusedTextColor = p.text, unfocusedTextColor = p.text,
            ),
        )
        val canSend = (text.isNotBlank() || hasFiles) && !busy
        Box(
            Modifier.padding(bottom = 6.dp).size(36.dp).clip(CircleShape)
                .background(if (busy || canSend) p.accent else p.line)
                .clickable(enabled = busy || canSend) {
                    if (busy) onStop() else if (onSend(text)) onText("")
                },
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (busy) Icons.Default.Stop else Icons.Default.ArrowUpward, if (busy) "Stop" else "Send",
                tint = p.onAccent, modifier = Modifier.size(20.dp))
        }
    }
}

@Composable
private fun FolderChip(folder: String?, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.padding(horizontal = 16.dp).clip(RoundedCornerShape(16.dp)).clickable(onClick = onClick)
            .border(1.dp, p.line, RoundedCornerShape(16.dp)).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Default.Folder, null, tint = p.muted, modifier = Modifier.size(14.dp))
        Spacer(Modifier.size(6.dp))
        Text(folder?.let(::shortDir) ?: "Choose a folder", color = p.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun FolderDialog(recent: List<String>, current: String?, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val p = LocalPalette.current
    var custom by remember { mutableStateOf(current ?: "") }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = p.bg,
        title = { Text("Folder for the new chat") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for (f in recent) {
                    Text(shortDir(f), color = if (f == current) p.accent else p.text, fontSize = 15.sp,
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { onPick(f) }.padding(vertical = 10.dp, horizontal = 4.dp))
                }
                Spacer(Modifier.size(8.dp))
                OutlinedTextField(custom, { custom = it }, label = { Text("Or a full path") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { TextButton({ onPick(custom.trim()) }, enabled = custom.trim().startsWith("/")) { Text("Use this") } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
    )
}

// ---------- Drawer ----------

@Composable
private fun Drawer(vm: AppModel, onPick: (Session) -> Unit, onNew: () -> Unit, onNotifications: () -> Unit) {
    val p = LocalPalette.current
    val context = LocalContext.current
    var confirmSignOut by remember { mutableStateOf(false) }
    ModalDrawerSheet(drawerContainerColor = p.bg, modifier = Modifier.widthIn(max = 320.dp)) {
        Column(Modifier.fillMaxSize().padding(horizontal = 12.dp)) {
            Spacer(Modifier.size(16.dp))
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 8.dp)) {
                Text("Anywhere", fontFamily = FontFamily.Serif, fontSize = 24.sp, color = p.text, modifier = Modifier.weight(1f))
                if (vm.sessionsLoading) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = p.muted)
                else IconButton(vm::refreshSessions) { Icon(Icons.Default.Refresh, "Refresh", tint = p.muted) }
            }
            Text("Chats on ${vm.device}", color = p.muted, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 8.dp))
            Spacer(Modifier.size(12.dp))
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = onNew).background(p.surface)
                    .padding(horizontal = 12.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Default.EditNote, null, tint = p.accent, modifier = Modifier.size(20.dp))
                Spacer(Modifier.size(10.dp))
                Text("New chat", color = p.text, fontSize = 15.sp, fontWeight = FontWeight.Medium)
            }
            vm.release?.takeIf { it.newer }?.let { r ->
                Spacer(Modifier.size(8.dp))
                Text("Update available: ${r.name}", color = p.accent, fontSize = 14.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(r.url)))
                    }.padding(12.dp))
            }
            vm.sessionsError?.let { Text(it, color = p.danger, fontSize = 13.sp, modifier = Modifier.padding(8.dp)) }
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(vertical = 8.dp)) {
                var lastGroup = ""
                for (s in vm.sessions) {
                    val g = group(s.modified)
                    if (g != lastGroup) {
                        lastGroup = g
                        item(key = "g-$g") {
                            Text(g, color = p.muted, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                                modifier = Modifier.padding(start = 8.dp, top = 14.dp, bottom = 4.dp))
                        }
                    }
                    item(key = s.id) { SessionRow(s, s.id == vm.chat?.id) { onPick(s) } }
                }
            }
            HorizontalDivider(color = p.line)
            Row(Modifier.fillMaxWidth().clickable(onClick = onNotifications).padding(horizontal = 8.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Notifications, null, tint = p.muted, modifier = Modifier.size(18.dp))
                Spacer(Modifier.size(8.dp))
                Text("Notifications", color = p.muted, fontSize = 14.sp)
            }
            Text("Sign out", color = p.muted, fontSize = 14.sp,
                modifier = Modifier.fillMaxWidth().clickable { confirmSignOut = true }.padding(horizontal = 8.dp, vertical = 14.dp))
            Text("Anywhere ${BuildConfig.VERSION_NAME}", color = p.muted, fontSize = 11.sp,
                modifier = Modifier.padding(start = 8.dp, bottom = 12.dp).navigationBarsPadding())
        }
    }
    if (confirmSignOut) AlertDialog(
        onDismissRequest = { confirmSignOut = false },
        containerColor = p.bg,
        title = { Text("Sign out?") },
        text = { Text("You'll need the token again to reconnect.") },
        confirmButton = { TextButton({ confirmSignOut = false; vm.signOut() }) { Text("Sign out") } },
        dismissButton = { TextButton({ confirmSignOut = false }) { Text("Cancel") } },
    )
}

@Composable
private fun SessionRow(s: Session, selected: Boolean, onClick: () -> Unit) {
    val p = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(if (selected) p.surface else p.bg)
            .clickable(onClick = onClick).padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (s.active) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(p.accent))
                Spacer(Modifier.size(6.dp))
            }
            Text(s.title, color = p.text, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(
            "${shortDir(s.cwd)} · ${if (s.entrypoint == "claude-desktop") "desktop" else "cli"}",
            color = p.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

private fun group(ms: Long): String {
    val day = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).toLocalDate()
    val d = ChronoUnit.DAYS.between(day, LocalDate.now())
    return when { d <= 0 -> "Today"; d == 1L -> "Yesterday"; d < 7 -> "Previous 7 days"; d < 30 -> "Previous 30 days"; else -> "Older" }
}

fun shortDir(dir: String): String = dir.replace(Regex("^/(home|Users)/[^/]+"), "~")
