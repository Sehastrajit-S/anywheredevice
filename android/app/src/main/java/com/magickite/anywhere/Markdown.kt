package com.magickite.anywhere

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Just enough Markdown for Claude's replies: headings, lists, quotes, fenced code, and inline **bold**,
// *italic*, `code` and [links](url) (shown as their text).
private sealed interface MdBlock {
    data class Para(val text: String) : MdBlock
    data class Heading(val level: Int, val text: String) : MdBlock
    data class Item(val marker: String, val text: String, val indent: Int) : MdBlock
    data class Quote(val text: String) : MdBlock
    data class Code(val text: String) : MdBlock
    data object Rule : MdBlock
}

private val ITEM = Regex("""^(\s*)([-*+]|\d+[.)])\s+(.*)$""")
private val HEADING = Regex("""^(#{1,6})\s+(.*)$""")

private fun parse(src: String): List<MdBlock> {
    val out = mutableListOf<MdBlock>()
    val para = StringBuilder()
    fun flush() {
        if (para.isNotBlank()) out.add(MdBlock.Para(para.toString().trim()))
        para.clear()
    }
    val lines = src.replace("\r\n", "\n").split("\n")
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val t = line.trim()
        when {
            t.startsWith("```") -> {
                flush()
                val code = StringBuilder()
                i++
                while (i < lines.size && !lines[i].trim().startsWith("```")) {
                    code.appendLine(lines[i]); i++
                }
                out.add(MdBlock.Code(code.toString().trimEnd()))
            }
            t.isEmpty() -> flush()
            t == "---" || t == "***" -> { flush(); out.add(MdBlock.Rule) }
            HEADING.matches(t) -> {
                flush()
                val m = HEADING.find(t)!!
                out.add(MdBlock.Heading(m.groupValues[1].length, m.groupValues[2]))
            }
            ITEM.matches(line) -> {
                flush()
                val m = ITEM.find(line)!!
                val marker = m.groupValues[2].let { if (it[0].isDigit()) it else "•" }
                out.add(MdBlock.Item(marker, m.groupValues[3], m.groupValues[1].length / 2))
            }
            t.startsWith(">") -> { flush(); out.add(MdBlock.Quote(t.removePrefix(">").trim())) }
            t.startsWith("|") -> { flush(); out.add(MdBlock.Code(t)) }   // tables: keep them aligned
            else -> { if (para.isNotEmpty()) para.append('\n'); para.append(t) }   // keep line breaks, like chat apps do
        }
        i++
    }
    flush()
    // Consecutive table rows -> one code block
    val merged = mutableListOf<MdBlock>()
    for (b in out) {
        val prev = merged.lastOrNull()
        if (b is MdBlock.Code && prev is MdBlock.Code && b.text.startsWith("|") && prev.text.lines().last().startsWith("|")) {
            merged[merged.lastIndex] = MdBlock.Code(prev.text + "\n" + b.text)
        } else merged.add(b)
    }
    return merged
}

private val INLINE = Regex("""\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)""")

fun inline(text: String, codeBg: androidx.compose.ui.graphics.Color): AnnotatedString = buildAnnotatedString {
    var pos = 0
    for (m in INLINE.findAll(text)) {
        append(text.substring(pos, m.range.first))
        val g = m.groupValues
        when {
            g[1].isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(g[1]) }
            g[2].isNotEmpty() -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = codeBg, fontSize = 13.sp)) { append(g[2]) }
            g[3].isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.Medium)) { append(g[3]) }
            g[5].isNotEmpty() -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(g[5]) }
            g[6].isNotEmpty() -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(g[6]) }
        }
        pos = m.range.last + 1
    }
    append(text.substring(pos))
}

@Composable
fun Markdown(text: String, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val blocks = remember(text) { parse(text) }
    val body = androidx.compose.ui.text.TextStyle(fontFamily = FontFamily.Serif, fontSize = 16.sp, lineHeight = 24.sp, color = p.text)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (b in blocks) when (b) {
            is MdBlock.Para -> Text(inline(b.text, p.surface2), style = body)
            is MdBlock.Heading -> Text(
                inline(b.text, p.surface2),
                style = body.copy(fontWeight = FontWeight.SemiBold, fontSize = if (b.level <= 2) 19.sp else 17.sp, lineHeight = 26.sp),
            )
            is MdBlock.Item -> Row(Modifier.padding(start = (b.indent * 16).dp)) {
                Text(b.marker, style = body, modifier = Modifier.width(if (b.marker == "•") 18.dp else 26.dp))
                Text(inline(b.text, p.surface2), style = body)
            }
            is MdBlock.Quote -> Text(inline(b.text, p.surface2), style = body.copy(color = p.muted, fontStyle = FontStyle.Italic),
                modifier = Modifier.padding(start = 12.dp))
            is MdBlock.Code -> Text(
                b.text,
                style = androidx.compose.ui.text.TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 19.sp, color = p.text),
                softWrap = false,
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(p.surface2)
                    .horizontalScroll(rememberScrollState()).padding(12.dp),
            )
            MdBlock.Rule -> androidx.compose.material3.HorizontalDivider(color = p.line)
        }
    }
}
