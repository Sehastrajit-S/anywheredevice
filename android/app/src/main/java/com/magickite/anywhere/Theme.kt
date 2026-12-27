package com.magickite.anywhere

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

// A warm, quiet palette: cream paper, soft greys, one terracotta accent. Follows the phone's dark mode.
@Immutable
data class Palette(
    val bg: Color,
    val surface: Color,      // drawer, input box, user bubbles
    val surface2: Color,     // code blocks, tool rows
    val line: Color,
    val text: Color,
    val muted: Color,
    val accent: Color,
    val onAccent: Color,
    val danger: Color,
)

private val Light = Palette(
    bg = Color(0xFFF7F5F0), surface = Color(0xFFEFECE4), surface2 = Color(0xFFE8E4DA), line = Color(0xFFDDD8CC),
    text = Color(0xFF2B2A27), muted = Color(0xFF7A766D), accent = Color(0xFFC8643B), onAccent = Color(0xFFFFFFFF),
    danger = Color(0xFFB3412E),
)
private val Dark = Palette(
    bg = Color(0xFF1F1E1C), surface = Color(0xFF2B2A27), surface2 = Color(0xFF34322E), line = Color(0xFF3D3B36),
    text = Color(0xFFECEAE4), muted = Color(0xFF9C978D), accent = Color(0xFFD9774C), onAccent = Color(0xFF1F1E1C),
    danger = Color(0xFFE07A66),
)

val LocalPalette = staticCompositionLocalOf { Light }

@Composable
fun AnywhereTheme(content: @Composable () -> Unit) {
    val p = if (isSystemInDarkTheme()) Dark else Light
    val scheme = if (isSystemInDarkTheme()) {
        darkColorScheme(primary = p.accent, onPrimary = p.onAccent, background = p.bg, surface = p.bg,
            onBackground = p.text, onSurface = p.text, surfaceVariant = p.surface, onSurfaceVariant = p.muted,
            outline = p.line, error = p.danger)
    } else {
        lightColorScheme(primary = p.accent, onPrimary = p.onAccent, background = p.bg, surface = p.bg,
            onBackground = p.text, onSurface = p.text, surfaceVariant = p.surface, onSurfaceVariant = p.muted,
            outline = p.line, error = p.danger)
    }
    androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides p) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
