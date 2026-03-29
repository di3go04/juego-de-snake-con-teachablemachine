// ==========================================
// 🔴 CONFIGURA TU MODELO AQUÍ
// Pega el enlace de Teachable Machine (con la barra final /)
// ==========================================
const URL_MODELO = "https://teachablemachine.withgoogle.com/models/ZPl-tlHIz/";

// ==========================================
// CONSTANTES DEL JUEGO
// ==========================================
const GRID_SIZE    = 20;              // px por celda
const GAME_SPEED   = 300;            // ms por tick (más alto = más lento)
const CONFIDENCE_THRESHOLD = 0.85;   // umbral de confianza para activar gesto
const SUSTAIN_FRAMES = 2;            // frames consecutivos para confirmar dirección

// ==========================================
// REFERENCIAS DOM
// ==========================================
const canvas        = document.getElementById('game-canvas');
const ctx           = canvas.getContext('2d');
const scoreEl       = document.getElementById('score');
const highScoreEl   = document.getElementById('high-score');
const labelList     = document.getElementById('label-container');
const actionValue   = document.getElementById('current-action');
const gameOverOv    = document.getElementById('game-over-overlay');
const startOv       = document.getElementById('start-overlay');
const loadingOv     = document.getElementById('loading-overlay');
const finalScoreEl  = document.getElementById('final-score');
const ledDot        = document.getElementById('led-dot');
const ledText       = document.getElementById('led-text');
const pipBar        = document.getElementById('pip-bar');

document.getElementById('start-btn').addEventListener('click', initAI);
document.getElementById('restart-btn').addEventListener('click', startGame);

// ==========================================
// ESTADO DEL JUEGO
// ==========================================
const TILE_W = canvas.width  / GRID_SIZE;
const TILE_H = canvas.height / GRID_SIZE;

let snake = [], food = {}, score = 0;
let dx = 0, dy = 0, nextDx = 1, nextDy = 0;
let highScore = parseInt(localStorage.getItem('snakeHS') || '0');
let gameInterval = null;
let isPlaying = false;

highScoreEl.textContent = fmt(highScore);

// ==========================================
// SUAVIZADO DE DIRECCIÓN (2 FRAMES)
// ==========================================
let pendingDir = null;   // { dx, dy }
let sustainCount = 0;    // cuántos frames llevamos con esa dirección

// ==========================================
// TEACHABLE MACHINE — INICIALIZACIÓN
// ==========================================
let model, webcam, maxPredictions;

async function initAI() {
    startOv.classList.add('hidden');
    loadingOv.classList.remove('hidden');

    try {
        model = await tmImage.load(URL_MODELO + "model.json", URL_MODELO + "metadata.json");
        maxPredictions = model.getTotalClasses();

        // Crear filas de predicción en el panel lateral
        labelList.innerHTML = '';
        for (let i = 0; i < maxPredictions; i++) {
            const row = document.createElement('div');
            row.className = 'pred-row';
            row.id = 'pred-' + i;
            labelList.appendChild(row);
        }

        // Configurar webcam (sin espejo: flip = false)
        webcam = new tmImage.Webcam(400, 300, false);
        await webcam.setup();
        await webcam.play();

        document.getElementById('webcam-placeholder').style.display = 'none';
        document.getElementById('webcam-container').appendChild(webcam.canvas);

        // LED verde
        ledDot.className = 'led green';
        ledText.textContent = 'IA ACTIVA';

        loadingOv.classList.add('hidden');

        // Arrancar bucles
        window.requestAnimationFrame(aiLoop);
        startGame();

    } catch (err) {
        console.error(err);
        loadingOv.classList.add('hidden');
        startOv.classList.remove('hidden');
        alert('Error al cargar el modelo. Verifica que la URL_MODELO en main.js sea correcta y que estés usando un servidor local (no file://).');
    }
}

// ==========================================
// BUCLE DE CÁMARA / IA
// ==========================================
async function aiLoop() {
    webcam.update();
    await predict();
    window.requestAnimationFrame(aiLoop);
}

async function predict() {
    const predictions = await model.predict(webcam.canvas);

    let topProb  = 0;
    let topClass = 'neutral';

    predictions.forEach((p, i) => {
        const pct   = Math.round(p.probability * 100);
        const name  = p.className;
        const color = pct >= 85 ? '#00e5ff' : '#3a5a66';

        // Renderizar fila de predicción
        const row = document.getElementById('pred-' + i);
        if (row) {
            row.innerHTML = `
                <div class="pred-top">
                    <span class="pred-name">${name}</span>
                    <span class="pred-pct" style="color:${color}">${pct}%</span>
                </div>
                <div class="pred-bar-bg">
                    <div class="pred-bar-fill" style="width:${pct}%; background:${color}; box-shadow: ${pct>=85?'0 0 6px '+color:'none'}"></div>
                </div>
            `;
        }

        if (p.probability > topProb) {
            topProb  = p.probability;
            topClass = name;
        }
    });

    // Barra de confianza en la PiP
    pipBar.style.width = `${Math.round(topProb * 100)}%`;

    // ¿Suficiente confianza?
    if (topProb >= CONFIDENCE_THRESHOLD) {
        const dir = mapGesture(topClass.toLowerCase().trim());

        if (dir) {
            if (pendingDir && dir.dx === pendingDir.dx && dir.dy === pendingDir.dy) {
                sustainCount++;
            } else {
                pendingDir   = dir;
                sustainCount = 1;
            }

            // Confirmar solo si se sostuvo SUSTAIN_FRAMES frames
            if (sustainCount >= SUSTAIN_FRAMES) {
                tryChangeDirection(dir.dx, dir.dy);
                actionValue.textContent = topClass;
            }
        }
    } else {
        pendingDir   = null;
        sustainCount = 0;
        actionValue.textContent = '—';
    }
}

// Convierte nombre de clase en vector de dirección
function mapGesture(cls) {
    if (cls === 'arriba')    return { dx:  0, dy: -1 };
    if (cls === 'abajo')     return { dx:  0, dy:  1 };
    if (cls === 'izquierda') return { dx: -1, dy:  0 };
    if (cls === 'derecha')   return { dx:  1, dy:  0 };
    return null; // neutral u otros → ignorar
}

// Aplica la nueva dirección (evitando 180°)
function tryChangeDirection(ndx, ndy) {
    if (!isPlaying) return;
    // Bloquear reversa directa
    if (ndx !== 0 && ndx === -dx) return;
    if (ndy !== 0 && ndy === -dy) return;
    nextDx = ndx;
    nextDy = ndy;
}

// ==========================================
// JUEGO — MOTOR SNAKE
// ==========================================
function startGame() {
    clearInterval(gameInterval);

    const sx = Math.floor(TILE_W / 2);
    const sy = Math.floor(TILE_H / 2);

    snake  = [{ x: sx, y: sy }, { x: sx-1, y: sy }, { x: sx-2, y: sy }];
    dx = 1; dy = 0;
    nextDx = 1; nextDy = 0;
    score  = 0;

    scoreEl.textContent = fmt(score);
    gameOverOv.classList.add('hidden');

    spawnFood();
    isPlaying = true;
    gameInterval = setInterval(tick, GAME_SPEED);
    render();
}

function spawnFood() {
    do {
        food = { x: Math.floor(Math.random() * TILE_W), y: Math.floor(Math.random() * TILE_H) };
    } while (snake.some(s => s.x === food.x && s.y === food.y));
}

function tick() {
    if (!isPlaying) return;

    dx = nextDx;
    dy = nextDy;

    const head = { x: snake[0].x + dx, y: snake[0].y + dy };
    snake.unshift(head);

    // Colisión paredes
    if (head.x < 0 || head.x >= TILE_W || head.y < 0 || head.y >= TILE_H) {
        return endGame();
    }

    // Colisión cuerpo
    if (snake.slice(1).some(s => s.x === head.x && s.y === head.y)) {
        return endGame();
    }

    // Comer
    if (head.x === food.x && head.y === food.y) {
        score += 10;
        scoreEl.textContent = fmt(score);
        spawnFood();
    } else {
        snake.pop();
    }

    render();
}

function endGame() {
    isPlaying = false;
    clearInterval(gameInterval);

    if (score > highScore) {
        highScore = score;
        localStorage.setItem('snakeHS', highScore);
        highScoreEl.textContent = fmt(highScore);
    }

    finalScoreEl.textContent = fmt(score);
    gameOverOv.classList.remove('hidden');
    render();
}

// ==========================================
// RENDERIZADO DEL CANVAS
// ==========================================
function render() {
    // Fondo
    ctx.fillStyle = '#030508';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Grid sutil
    ctx.strokeStyle = 'rgba(0, 255, 65, 0.03)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= canvas.width; x += GRID_SIZE) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += GRID_SIZE) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }

    // Comida (rojo neón pulsante)
    drawCell(food.x, food.y, '#ff2244', 18);

    // Serpiente
    snake.forEach((seg, i) => {
        if (i === 0) {
            // Cabeza: blanco brillante
            drawCell(seg.x, seg.y, '#ffffff', 16);
        } else {
            // Cuerpo: degradado de cyan neón
            const alpha = Math.max(0.3, 1 - i / snake.length);
            drawCell(seg.x, seg.y, `rgba(0, 229, 255, ${alpha})`, 10 * alpha);
        }
    });
}

function drawCell(gx, gy, color, glowSize = 0) {
    const pad = 2;
    const x   = gx * GRID_SIZE + pad;
    const y   = gy * GRID_SIZE + pad;
    const s   = GRID_SIZE - pad * 2;

    ctx.shadowBlur  = glowSize;
    ctx.shadowColor = color;
    ctx.fillStyle   = color;
    ctx.beginPath();
    ctx.roundRect(x, y, s, s, 3);
    ctx.fill();
    ctx.shadowBlur = 0;
}

// ==========================================
// CONTROLES TECLADO (FALLBACK)
// ==========================================
document.addEventListener('keydown', e => {
    if (!isPlaying) return;
    const map = {
        ArrowUp:    { dx:  0, dy: -1 },
        ArrowDown:  { dx:  0, dy:  1 },
        ArrowLeft:  { dx: -1, dy:  0 },
        ArrowRight: { dx:  1, dy:  0 },
    };
    if (map[e.key]) {
        e.preventDefault();
        tryChangeDirection(map[e.key].dx, map[e.key].dy);
    }
});

// ==========================================
// UTILIDADES
// ==========================================
function fmt(n) {
    return String(n).padStart(3, '0');
}

// Render inicial estático
render();
