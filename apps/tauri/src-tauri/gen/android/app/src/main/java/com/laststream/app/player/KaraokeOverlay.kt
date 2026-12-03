package com.laststream.app.player

import android.annotation.SuppressLint
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.SystemClock
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.CharacterStyle
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.text.style.UpdateAppearance
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Sous-titre karaoké du lecteur natif (LAST-1729) : la réplique en cours est dessinée ici. Le mot dit se remplit de couleur au
 * rythme de la voix sans changer de taille (« sweep », avec une lueur : « glow »), ou une pastille glisse dessous (« pill ») ;
 * une couleur par personnage quand la page les donne.
 * Toucher un mot met la lecture en pause et ouvre une bulle (sens du mot et « Ajouter au carnet ») remplie par la page.
 *
 * `time()` : heure du fichier de sous-titres ; `playing()` : lecture en cours (l'animation s'arrête en pause) ;
 * `onWord(cue, word)` : mot touché ; `onAdd(cue, word)` : ajout au carnet demandé.
 */
@SuppressLint("ClickableViewAccessibility")
class KaraokeOverlay(
    private val host: android.app.Activity,
    private val kit: UiKit,
    parent: FrameLayout,
    private val time: () -> Double,
    private val playing: () -> Boolean,
    private val onWord: (Int, Int) -> Unit,
    private val onAdd: (Int, Int) -> Unit,
) {
    private val line = TextView(host).apply {
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        textSize = 22f
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        setShadowLayer(kit.dp(4).toFloat(), 0f, kit.dp(1).toFloat(), Color.BLACK)
        setPadding(kit.dp(12), kit.dp(4), kit.dp(12), kit.dp(4))
        visibility = View.GONE
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    /** Pastille du style « pill » : un rectangle arrondi qui glisse vers le mot dit, dessiné sous la réplique. */
    private val pillRect = RectF()
    private val pillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var pillOn = false
    private val pill = object : View(host) {
        override fun onDraw(c: Canvas) {
            if (pillOn) c.drawRoundRect(pillRect, kit.dp(6).toFloat(), kit.dp(6).toFloat(), pillPaint)
        }
    }
    private val bubbleLayer = FrameLayout(host).apply {
        visibility = View.GONE
        isClickable = true
        setOnClickListener { closeBubble() }
    }
    private val bubble = LinearLayout(host).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(kit.dp(18), kit.dp(16), kit.dp(18), kit.dp(16))
        background = kit.round(Tokens.SHEET, 16f, Tokens.BORDER, 1)
        isClickable = true // un toucher dans la bulle ne la ferme pas
    }

    private var cues: List<KaraokeCue> = emptyList()
    private var shownCue = -1
    private var ranges = IntArray(0)
    private var text = ""
    private var lastKey = ""
    private var downWord = -1
    private var picked = -1
    private var running = false
    private var raised = false
    private var info: KaraokeWordInfo? = null
    private var style = "sweep"
    private var sweep: SweepSpan? = null
    private var sweepWord = -1
    private var lastFrameMs = 0L

    val active: Boolean get() = cues.isNotEmpty()

    init {
        parent.addView(pill, FrameLayout.LayoutParams(-1, -1))
        parent.addView(line, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { bottomMargin = kit.dp(40); leftMargin = kit.dp(32); rightMargin = kit.dp(32) })
        bubbleLayer.addView(bubble, FrameLayout.LayoutParams(kit.dp(340), -2, Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM).apply { bottomMargin = kit.dp(120) })
        parent.addView(bubbleLayer, FrameLayout.LayoutParams(-1, -1))
        // Seuls les mots prennent le toucher : à côté, il passe à la vidéo et aux commandes (gestes, affichage des commandes).
        line.setOnTouchListener { _, e -> onLineTouch(e) }
    }

    /** Nouvelle liste (ou mise à jour) ; liste vide : karaoké arrêté. */
    fun setCues(list: List<KaraokeCue>) {
        cues = list
        lastKey = ""
        if (list.isEmpty()) { line.visibility = View.GONE; shownCue = -1; hidePill(); closeBubble() } else wake()
    }

    /** Style choisi dans le panneau des sous-titres. */
    fun setStyle(s: String) {
        val v = KaraokeLogic.parseStyle(s)
        if (v == style) return
        style = v
        lastKey = ""
        render()
    }

    /** Commandes affichées : la réplique remonte au-dessus de la barre du bas. */
    fun setRaised(on: Boolean) {
        if (raised == on) return
        raised = on
        line.animate().translationY(if (on) -kit.dp(110).toFloat() else 0f).setDuration(180).start()
    }

    /** Relance l'animation (lecture reprise, saut, nouvelles répliques). */
    fun wake() {
        if (running || !active) return
        running = true
        line.postOnAnimation(frame)
    }

    fun stop() { running = false }

    private val frame = object : Runnable {
        override fun run() {
            if (!running) return
            render()
            if (playing() && active) line.postOnAnimation(this) else running = false
        }
    }

    /** Dessine la réplique à l'heure courante ; les spans ne changent que si l'état d'un mot change, le remplissage à chaque image. */
    fun render() {
        if (!active) return
        val t = time()
        val idx = KaraokeLogic.cueAt(cues, t)
        if (idx < 0) {
            if (line.visibility != View.GONE) line.visibility = View.GONE
            shownCue = -1
            hidePill()
            return
        }
        val cue = cues[idx]
        if (idx != shownCue) {
            shownCue = idx
            val (s, r) = KaraokeLogic.layout(cue.words)
            text = s
            ranges = r
            lastKey = ""
            line.contentDescription = s
        }
        val st = KaraokeLogic.wordStates(cue.times, t)
        val now = st.indexOfFirst { it > 0 }
        // Clé : états arrondis (la progression du mot en cours est appliquée à part, sans refaire les spans).
        val key = idx.toString() + ":" + st.joinToString("") { if (it < 0) "p" else if (it > 0) "n" else "f" } + picked + style
        if (key != lastKey) {
            lastKey = key
            sweep = null
            sweepWord = -1
            val sp = SpannableString(text)
            for (i in st.indices) {
                val a = ranges[2 * i]
                val b = ranges[2 * i + 1]
                val own = KaraokeLogic.colorOf(cue, i, YELLOW)
                when {
                    i == picked && shownCue == info?.cue -> sp.setSpan(ForegroundColorSpan(YELLOW), a, b, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    st[i] > 0 && style == "pill" -> sp.setSpan(ForegroundColorSpan(DARK), a, b, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    st[i] > 0 -> SweepSpan(own, DIM, style == "glow").also { sweep = it; sweepWord = i; sp.setSpan(it, a, b, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
                    st[i] < 0 -> sp.setSpan(ForegroundColorSpan(if (cue.colors != null) own else Color.WHITE), a, b, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    else -> sp.setSpan(ForegroundColorSpan(DIM), a, b, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
                if (i == picked) sp.setSpan(StyleSpan(Typeface.BOLD_ITALIC), a, b, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
            line.text = sp
            if (line.visibility != View.VISIBLE) line.visibility = View.VISIBLE
        }
        val layout = line.layout
        val ready = layout != null && layout.text.length == text.length
        // Remplissage du mot dit : position du bord dans le texte, mise à jour à chaque image sans relayout.
        val sw = sweep
        if (sw != null && sweepWord == now && ready) {
            sw.x0 = layout!!.getPrimaryHorizontal(ranges[2 * now])
            sw.x1 = sw.x0 + layout.paint.measureText(text, ranges[2 * now], ranges[2 * now + 1])
            sw.p = st[now]
            line.invalidate()
        }
        if (style == "pill" && now >= 0 && ready) movePill(cue, now, layout!!) else hidePill()
    }

    /** Pastille : rattrapage exponentiel vers le mot dit (pas de saut), dans les coordonnées du calque. */
    private fun movePill(cue: KaraokeCue, w: Int, layout: android.text.Layout) {
        val a = ranges[2 * w]
        val l = layout.getLineForOffset(a)
        val pad = kit.dp(4).toFloat()
        val ox = line.x + line.totalPaddingLeft
        val oy = line.y + line.totalPaddingTop
        val x0 = ox + layout.getPrimaryHorizontal(a) - pad
        val x1 = x0 + layout.paint.measureText(text, a, ranges[2 * w + 1]) + 2 * pad
        val y0 = oy + layout.getLineTop(l)
        val y1 = oy + layout.getLineBottom(l)
        val nowMs = SystemClock.uptimeMillis()
        val dt = if (lastFrameMs == 0L) 1f else ((nowMs - lastFrameMs) / 1000f).coerceIn(0f, 0.1f)
        lastFrameMs = nowMs
        if (!pillOn) pillRect.set(x0, y0, x1, y1) else {
            val k = (dt * 18f).coerceAtMost(1f)
            pillRect.set(pillRect.left + (x0 - pillRect.left) * k, y0, pillRect.right + (x1 - pillRect.right) * k, y1)
        }
        pillPaint.color = KaraokeLogic.colorOf(cue, w, YELLOW)
        pillOn = true
        pill.invalidate()
    }

    private fun hidePill() {
        lastFrameMs = 0L
        if (!pillOn) return
        pillOn = false
        pill.invalidate()
    }

    private fun wordUnder(e: MotionEvent): Int {
        val layout = line.layout ?: return -1
        val y = (e.y - line.totalPaddingTop + line.scrollY).toInt()
        val x = e.x - line.totalPaddingLeft + line.scrollX
        val l = layout.getLineForVertical(y)
        if (x < layout.getLineLeft(l) || x > layout.getLineRight(l)) return -1
        return KaraokeLogic.wordAt(ranges, layout.getOffsetForHorizontal(l, x))
    }

    private fun onLineTouch(e: MotionEvent): Boolean {
        if (shownCue < 0 || line.visibility != View.VISIBLE) return false
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> { downWord = wordUnder(e); return downWord >= 0 }
            MotionEvent.ACTION_UP -> {
                val w = wordUnder(e)
                if (w >= 0 && w == downWord) {
                    picked = w
                    lastKey = ""
                    showBubble(KaraokeWordInfo(shownCue, w, cues[shownCue].words[w], "", emptyList(), "", added = false, busy = true))
                    render()
                    onWord(shownCue, w)
                }
                downWord = -1
                return true
            }
            MotionEvent.ACTION_CANCEL -> { downWord = -1; return true }
        }
        return downWord >= 0
    }

    /** Réponse de la page pour le mot touché ; une réponse pour un autre mot est ignorée. */
    fun onWordInfo(i: KaraokeWordInfo) {
        val cur = info ?: return
        if (i.cue != cur.cue || i.word != cur.word || bubbleLayer.visibility != View.VISIBLE) return
        showBubble(i)
    }

    private fun showBubble(i: KaraokeWordInfo) {
        info = i
        bubble.removeAllViews()
        val head = LinearLayout(host).apply { orientation = LinearLayout.HORIZONTAL; setGravity(Gravity.BOTTOM) }
        head.addView(kit.text(i.title, 22f, Tokens.TEXT, 800, sora = true))
        if (i.lang.isNotEmpty()) head.addView(kit.text(i.lang.uppercase(), 11f, Tokens.DIM, 800).apply { setPadding(kit.dp(8), 0, 0, kit.dp(3)) })
        bubble.addView(head)
        val body = when {
            i.busy -> "Recherche dans le Wiktionnaire…"
            i.senses.isEmpty() -> "Pas de définition trouvée pour ce mot."
            else -> i.senses.mapIndexed { n, s -> "${n + 1}. $s" }.joinToString("\n")
        }
        bubble.addView(kit.text(body, 15f, Tokens.SOFT, 500).apply { setPadding(0, kit.dp(8), 0, 0); setLineSpacing(kit.dp(2).toFloat(), 1f) })
        if (i.note.isNotEmpty()) bubble.addView(kit.text(i.note, 14f, Tokens.DIM, 500).apply { setTypeface(typeface, Typeface.ITALIC); setPadding(0, kit.dp(8), 0, 0) })
        val label = if (i.added) "Dans ton carnet ✓" else "Ajouter au carnet"
        val add = kit.textButton(null, label) { if (info?.added != true) { info = info?.copy(busy = true); onAdd(i.cue, i.word) } }.apply {
            background = kit.round(if (i.added) Tokens.SURFACE else Tokens.ACCENT, 10f)
            isEnabled = !i.added
        }
        bubble.addView(add, LinearLayout.LayoutParams(-2, -2).apply { topMargin = kit.dp(14) })
        bubbleLayer.visibility = View.VISIBLE
        bubbleLayer.bringToFront()
        add.requestFocus()
    }

    val bubbleOpen: Boolean get() = bubbleLayer.visibility == View.VISIBLE

    /** Mot en cours de remplissage : la couleur avance de gauche à droite, bord adouci ; lueur de sa couleur en option. */
    private class SweepSpan(val fill: Int, val rest: Int, val glow: Boolean) : CharacterStyle(), UpdateAppearance {
        var x0 = 0f
        var x1 = 0f
        var p = 0.0

        override fun updateDrawState(tp: TextPaint) {
            if (x1 <= x0) { tp.color = rest; return }
            val w = x1 - x0
            val edge = x0 + w * (p * 1.16 - 0.08).toFloat()
            val d = w * 0.08f
            tp.color = Color.WHITE
            tp.shader = LinearGradient(edge - d, 0f, edge + d, 0f, fill, rest, Shader.TileMode.CLAMP)
            if (glow) {
                val alpha = (minOf(1.0, p * 4) * 200).toInt()
                tp.setShadowLayer(tp.textSize * 0.45f, 0f, 0f, (fill and 0xFFFFFF) or (alpha shl 24))
            }
        }
    }

    private companion object {
        val YELLOW = 0xFFFFD84D.toInt()
        val DIM = 0x99FFFFFF.toInt()
        val DARK = 0xFF141218.toInt()
    }

    fun closeBubble() {
        bubbleLayer.visibility = View.GONE
        info = null
        if (picked >= 0) { picked = -1; lastKey = ""; render() }
    }
}
