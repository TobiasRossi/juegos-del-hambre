"use strict";
const socket = io();
const esHost = location.pathname === "/host";
document.body.classList.toggle("host", esHost);
const app = document.getElementById("app");
const VEL = typeof window.HG_VEL === "number" ? window.HG_VEL : 1; // escala de tiempos (los tests la reducen)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const vibrar = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* sin vibración */ } };

// ───────────────────────── Datos de interfaz ─────────────────────────
const ACCIONES = {
  buscar_comida: ["🍎", "Buscar comida"], buscar_agua: ["💧", "Buscar agua"], buscar_medicina: ["🌿", "Buscar medicina"], esconderse: ["🫥", "Esconderse"],
  descansar: ["😴", "Descansar"], explorar: ["🧭", "Explorar"], cazar: ["🏹", "Cazar"],
};
const HINTS = {
  buscar_comida: "Mejor en el bosque", buscar_agua: "Mejor en el río", buscar_medicina: "Cura el envenenamiento", esconderse: "Más difícil que te vean",
  descansar: "Recuperás energía y vida", explorar: "Objetos, armas y rastros", cazar: "Comida… y más riesgo de pelea",
};
const ZONA_EMO = { bosque: "🌲", rio: "🌊", pradera: "🌾", cueva: "🪨", cornucopia: "🏛️" };
const ZONA_NOM = { bosque: "Bosque", rio: "Río", pradera: "Pradera", cueva: "Cueva", cornucopia: "Cornucopia" };
const ZONAS = Object.fromEntries(Object.keys(ZONA_EMO).map((k) => [k, `${ZONA_EMO[k]} ${ZONA_NOM[k]}`]));
const OPCIONES = {
  atacar: ["⚔️", "Atacar", "Pelear con lo que tengas"], aliarse: ["🤝", "Proponer alianza", "Si el otro ataca, te traiciona por sorpresa"],
  huir: ["🏃", "Huir", "Escapar sin pelear (puede alcanzarte)"], perdonar: ["🕊️", "Perdonar y aliarse", "Dejar el rencor atrás"],
  lealtad: ["🛡️", "Seguir leal", "Compartir y seguir juntos"], traicionar: ["🗡️", "Traicionar", "Atacar por sorpresa a tu aliado"],
  separarse: ["👋", "Separar caminos", "Cada uno por su lado"],
};
const ITEMS = { botiquin: "🩹 Botiquín", comida: "🥫 Comida", botella: "🧴 Botella" };
const ARMA_BASE = { hacha: "🪓 Hacha", espada: "⚔️ Espada", daga: "🗡️ Daga" };
let ARMAS = {};

const REGLAS_DEF = { danoZonaCerrada: 30, cierreInicio: 2, cierreCada: 2, armas: { hacha: { golpes: 1, dano: 40 }, espada: { golpes: 2, dano: 20 }, daga: { golpes: 4, dano: 10 } } };
let reglas = REGLAS_DEF;
const golpesTxt = (k) => { const a = reglas.armas[k]; return `${a.golpes} ${a.golpes === 1 ? "golpe" : "golpes"} de ${a.dano}`; };
function construirArmas() { ARMAS = Object.fromEntries(Object.entries(ARMA_BASE).map(([k, n]) => [k, `${n} (${golpesTxt(k)})`])); }
construirArmas();

// Avatares: círculo de color (según el nombre) con la inicial.
const hue = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) % 360; };
const limpio = (n) => String(n).replace(/\s*🤖\s*$/u, "");
const avatar = (nombre, tam = "") => `<span class="av ${tam}" style="--h:${hue(limpio(nombre))}">${esc(([...limpio(nombre)][0] || "?").toUpperCase())}</span>`;
const lineas = (arr) => (arr && arr.length ? arr.map((l) => `<p>${esc(l)}</p>`).join("") : '<p class="mut">Nada destacable.</p>');

const LLAMA = `<svg class="llama" viewBox="0 0 34 42" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ff6a2b"/><stop offset="1" stop-color="#ffd978"/></linearGradient></defs><path d="M17 1c2 8 12 13 12 25 0 8-5 15-12 15S5 34 5 26c0-6 3-9 5-12 1 4 3 6 5 6-2-8 0-14 2-19z" fill="url(#lg)"/><path d="M17 41c-4 0-7-3-7-7 0-4 4-6 5-10 3 3 9 6 9 11 0 4-3 6-7 6z" fill="#fff3c4" opacity=".75"/></svg>`;
const marca = (sub = "") => `<div class="marca">${LLAMA}<div><div class="logo-titulo">Juegos del Hambre</div>${sub ? `<small>${sub}</small>` : ""}</div></div>`;

/** Mapa de la arena: Cornucopia al centro y las 4 zonas alrededor. Las cerradas se ven en rojo. */
function mapaHtml({ cerradas = [], actual = null, sel = null, interactivo = false, grande = false, nueva = null }) {
  const t = (k) => {
    const cerr = cerradas.includes(k);
    const cls = `zona z-${k} ${cerr ? "cerrada" : ""} ${sel === k ? "sel" : ""} ${actual === k ? "aca" : ""} ${nueva === k ? "nueva" : ""}`;
    const inner = `<span class="zi">${ZONA_EMO[k]}</span><span class="zn">${ZONA_NOM[k]}</span>${actual === k ? '<span class="pin">📍 estás acá</span>' : ""}${cerr ? '<span class="cerr">✖ cerrada</span>' : ""}`;
    return interactivo ? `<button class="${cls}" data-z="${k}">${inner}</button>` : `<div class="${cls}" data-zona="${k}">${inner}</div>`;
  };
  return `<div class="mapa ${grande ? "grande" : ""}">${["bosque", "rio", "cornucopia", "pradera", "cueva"].map(t).join("")}</div>`;
}

/** Aviso temporal a pantalla completa (se agrega fuera de #app para sobrevivir a los re-render). */
function velo(html, clase, ms) {
  const d = document.createElement("div");
  d.className = clase;
  d.innerHTML = html;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), ms * VEL);
}

// ───────────────────────── Tutorial ─────────────────────────
function paginasTutorial() {
  return [
    { t: "🎯 El objetivo", h: `<p>Sos un participante de los Juegos del Hambre: una arena donde solo uno sale con vida.</p>
      <p>Cada día decidís qué hacer y el juego simula lo que pasa. <b>Gana el último que quede en pie.</b></p>
      <p class="mut">No necesitás saber nada más para empezar. Podés volver a leer esto cuando quieras.</p>` },
    { t: "📊 Tu estado", h: `<ul><li>❤️ <b>Vida:</b> si llega a 0, caés.</li>
      <li>🍎 <b>Hambre</b> y 💧 <b>Sed:</b> bajan todos los días. Con 0 perdés vida.</li>
      <li>⚡ <b>Energía:</b> actuar y moverte la gasta; descansar la recupera.</li></ul>
      <p>Tenés una 🎒 mochila de 4 lugares, y <b>un arma</b>. Lo que llevás lo usás vos cuando quieras: nada se consume solo.</p>
      <p>Ojo: algunas cosas salen mal, como trampas, caídas o envenenarte con comida o agua en mal estado.</p>` },
    { t: "🗓️ Cómo es un día", h: `<ol><li><b>Elegís qué hacer</b>, a qué zona ir y qué objetos usar.</li>
      <li>Si encontraste comida o agua, <b>decidís qué hacer con eso</b>.</li>
      <li>Si te cruzás con otro jugador, <b>decidís qué hacer con él</b>.</li>
      <li>Leés el <b>resumen</b> de lo que te pasó.</li></ol>
      <p>No hay cuenta regresiva: el día avanza cuando decidieron todos, o cuando el host lo decide. Tomate tu tiempo para leer.</p>
      <p>Si tenés aliados, mientras decidís ves qué eligieron ellos, para poder acompañarlos.</p>
      <p class="mut">Lo que te pasa es privado: en la pantalla grande solo se anuncia quién cae.</p>` },
    { t: "🧭 Acciones y zonas", h: `<ul><li>🍎 <b>Buscar comida</b> (mejor en el bosque)</li><li>💧 <b>Buscar agua</b> (mejor en el río)</li>
      <li>🌿 <b>Buscar medicina:</b> hierbas o botiquines para curar el envenenamiento</li>
      <li>🫥 <b>Esconderse:</b> es más difícil que te encuentren y a veces ves a quien actúa cerca, pero casi no recuperás energía</li>
      <li>😴 <b>Descansar:</b> recuperás energía y algo de vida</li>
      <li>🧭 <b>Explorar:</b> objetos, armas y rastros de otros</li><li>🏹 <b>Cazar:</b> buena comida, pero más chances de pelea</li></ul>
      <p>Zonas: 🌲 Bosque, 🌊 Río, 🌾 Pradera, 🪨 Cueva (te protege de las tormentas) y 🏛️ Cornucopia, el centro: casi sin comida ni agua, pero con armas y banquetes. Cambiar de zona gasta energía.</p>` },
    { t: "🎒 Hallazgos y mochila", h: `<p>Si buscando comida o agua encontrás algo, elegís: <b>consumirlo ahora</b>, <b>guardarlo</b> o <b>tirarlo</b>.</p>
      <p>Lo que sale de la naturaleza puede estar en mal estado. Fijate en la señal: <i>"se ve en buen estado"</i> o <i>"algo no termina de cerrar"</i>. <b>La señal ayuda, pero no es perfecta</b>: a veces avisa de más y a veces falla.</p>
      <p>Si te envenenás, perdés vida cada día. Curalo con 🌿 buscar medicina o con un 🩹 botiquín.</p>
      <p>Lo guardado lo usás en cualquier día, antes de actuar. 🥫 La comida enlatada, 🧴 la botella y 🩹 el botiquín son siempre seguros.</p>` },
    { t: "⚔️ Encuentros y alianzas", h: `<p>Si coinciden varios en una zona, <b>puede</b> haber un encuentro (no siempre). Ahí elegís:</p>
      <ul><li>⚔️ <b>Atacar</b></li><li>🤝 <b>Proponer alianza</b></li><li>🏃 <b>Huir</b></li></ul>
      <p>Ves el arma del otro, pero no su vida ni sus datos. Cuidado: si proponés una alianza y el otro ataca, <b>te traiciona por sorpresa</b>.</p>
      <p>Los aliados potencian tus golpes si están en tu zona y descansan mejor juntos, pero <b>un aliado también puede traicionarte</b>. Si alguien te traicionó, más adelante podés 🕊️ perdonarlo.</p>` },
    { t: "🗡️ Armas y peleas", h: `<p>En una pelea, cada ronda cada arma golpea distinto:</p>
      <ul><li>🗡️ <b>Daga:</b> ${golpesTxt("daga")}</li><li>⚔️ <b>Espada:</b> ${golpesTxt("espada")}</li><li>🪓 <b>Hacha:</b> ${golpesTxt("hacha")}</li></ul>
      <p>Cada golpe puede fallar. El daño por ronda es parecido: cambia <b>cómo llega</b>. La daga es constante y pareja; el hacha es de todo o nada y puede liquidar de un golpe a alguien débil. Sin arma pegás mucho menos.</p>
      <p>Atacar por sorpresa, o a alguien que huye, te da una ronda gratis.</p>
      <p>Las armas se encuentran explorando, quedándote en la Cornucopia, en banquetes o por patrocinadores. Solo llevás una: si encontrás otras, al día siguiente elegís cuál te quedás.</p>` },
    { t: "🔥 La arena se cierra", h: `<ul><li>⚠️ Desde el día ${reglas.cierreInicio}, <b>cada ${reglas.cierreCada} días una zona se cierra</b> y no avisa.</li>
      <li>Podés quedarte en una zona cerrada, pero <b>perdés ${reglas.danoZonaCerrada} de vida por turno</b>. Las zonas cerradas se ven en rojo.</li>
      <li>⛈️ Hay tormentas, 🍖 banquetes en la Cornucopia y 🪂 paracaídas de patrocinadores.</li>
      <li>⚔️ Cuando quedan <b>solo dos</b>, se enfrentan en un duelo final obligatorio.</li></ul>` },
    { t: "💡 Consejos", h: `<ul><li>Cuidá el hambre y la sed antes que nada.</li>
      <li>Si algo parece raro, no lo comas: tirarlo cuesta menos que envenenarte.</li>
      <li>No muestres tu celular: tus decisiones y tu estado son secretos.</li>
      <li>Si se te cierra la página, volvé a abrirla en el mismo celular: tu jugador te espera.</li></ul>` },
  ];
}

// ───────────────────────── Jugador (celular) ─────────────────────────
let sesion = JSON.parse(localStorage.getItem("hg_sesion") || "null");
function nuevaSel() { return { accion: null, zona: null, arma: null, usar: [] }; }
let est = null, historial = {}, sel = nuevaSel(), paso = 0;
let statsPrev = null, pantallaPrev = "", diaPrev = 0, vivoPrev = null;
const abiertos = new Set(); // <details> que el jugador dejó abiertos (sobreviven a los re-render)
const provisionTxt = (p) => `${p.tipo === "agua" ? "💧" : "🍎"} ${esc(p.nombre)} (${p.senal === "sospechosa" ? "aspecto raro" : "se ve bien"})`;

function vistaUnirse(error = "") {
  const sala = new URLSearchParams(location.search).get("sala") || sesion?.codigo || "";
  app.innerHTML = `${marca("Una arena. Un vencedor.")}<div class="carta">
    <label for="c">Código de sala</label><input id="c" maxlength="4" value="${esc(sala)}" autocapitalize="characters" autocomplete="off" style="text-transform:uppercase;letter-spacing:8px;font-size:24px;text-align:center;font-family:var(--titulo);font-weight:800">
    <label for="n">Tu nombre</label><input id="n" maxlength="16" autocomplete="off" value="${esc(sesion?.nombre || "")}">
    <label for="g">Sexo (cambia solo los textos)</label>
    <select id="g"><option value="x">Prefiero no decir</option><option value="f">Mujer</option><option value="m">Hombre</option></select>
    <p class="err">${esc(error)}</p><button id="ir">Entrar a la arena</button></div>`;
  document.getElementById("ir").onclick = () => {
    const datos = { codigo: document.getElementById("c").value.trim().toUpperCase(), nombre: document.getElementById("n").value, genero: document.getElementById("g").value, token: sesion?.token };
    socket.emit("jugador:unirse", datos, (r) => {
      if (!r.ok) return vistaUnirse(r.error);
      sesion = { codigo: r.codigo, nombre: datos.nombre, token: r.token };
      localStorage.setItem("hg_sesion", JSON.stringify(sesion));
    });
  };
}

function statHtml(clave, etiqueta, icono, valor) {
  const prev = statsPrev ? statsPrev[clave] : 0;
  return `<div class="stat"><div class="fila"><span>${icono} ${etiqueta}</span><b>${Math.round(valor)}</b></div>
    <div class="barra s-${clave} ${valor < 30 ? "baja" : ""}"><i style="--w:${valor}%;--d:${prev}%"></i></div></div>`;
}

function renderLobbyJugador() {
  const pags = paginasTutorial();
  paso = Math.max(0, Math.min(paso, pags.length - 1));
  const pg = pags[paso], ultima = paso === pags.length - 1;
  const [ico, ...resto] = pg.t.split(" ");
  app.className = "";
  app.innerHTML = `${marca("Sala de espera")}
    <div class="carta"><div style="text-align:center"><small class="mut">Sala</small><br><span class="codigo-pill">${esc(est.codigo)}</span></div>
    <p style="text-align:center">¡Ya estás dentro! Esperando que el host inicie los Juegos…</p>
    <div class="gente">${est.nombres.map((n) => `<span class="persona">${avatar(n)}${esc(n)}</span>`).join("")}</div></div>
    <h2>Cómo se juega</h2><div class="carta tuto"><div class="ico">${ico}</div><h3>${resto.join(" ")}</h3>${pg.h}</div>
    <div class="puntos">${pags.map((_, i) => `<i class="${i === paso ? "on" : ""}"></i>`).join("")}</div>
    <div class="grid" style="margin-top:12px"><button class="sec" id="tp" ${paso === 0 ? "disabled" : ""}>← Anterior</button>
    <button id="tn">${ultima ? "Volver al inicio" : "Siguiente →"}</button></div>
    <p class="mut" style="text-align:center">${paso + 1} / ${pags.length}</p>`;
  document.getElementById("tp").onclick = () => { paso--; renderJugador(); };
  document.getElementById("tn").onclick = () => { paso = ultima ? 0 : paso + 1; renderJugador(); };
}

function renderJugador() {
  if (!est) return;
  if (est.fase === "lobby") return renderLobbyJugador();
  const { vista: v } = est, y = v.yo;

  // Animaciones de transición: solo cuando cambia la pantalla (no en cada actualización menor).
  const clave = `${est.fase}|${v.dia}|${!!est.participa}|${!!est.respondio}|${y.vivo}`;
  const nueva = clave !== pantallaPrev;
  pantallaPrev = clave;
  if (nueva && y.vivo) {
    if (est.fase === "eligiendo" && v.dia !== diaPrev) velo(`<small>Amanece en la arena</small><b>Día ${v.dia}</b>`, "splash-dia", 2000);
    if ((est.fase === "eligiendo" || est.participa) && !est.respondio && ["eligiendo", "hallazgos", "encuentros"].includes(est.fase)) vibrar(est.fase === "encuentros" ? [120, 80, 120] : 80);
  }
  if (est.fase === "eligiendo") diaPrev = v.dia;
  if (vivoPrev === true && y.vivo === false) { velo(`<span>✝</span><b>Caíste</b>`, "velo-caida", 4000); vibrar([300, 120, 300]); }
  vivoPrev = y.vivo;

  const titulo = est.fase === "resumen" ? `Resumen <small>día ${est.diaResumen}</small>` : est.fase === "fin" ? "Fin" : `Día ${v.dia}`;
  const cab = `<div class="top"><div class="dia">${titulo}</div><span class="pill">👥 ${v.vivos} ${v.vivos === 1 ? "vivo" : "vivos"}</span></div>
    <div class="carta estado"><div class="stats">${statHtml("vida", "Vida", "❤️", y.vida)}${statHtml("hambre", "Hambre", "🍎", y.hambre)}${statHtml("sed", "Sed", "💧", y.sed)}${statHtml("energia", "Energía", "⚡", y.energia)}</div>
    <div class="pills"><span class="pill">📍 ${ZONAS[y.zona]}</span><span class="pill">🎒 ${y.mochila.usados}/${y.mochila.max}</span>
    ${y.arma ? `<span class="pill">${ARMAS[y.arma]}</span>` : '<span class="pill mut">Sin arma</span>'}
    ${y.envenenado ? '<span class="pill mal">🤢 Envenenado</span>' : ""}${y.herido ? '<span class="pill mal">🩸 Herido</span>' : ""}
    ${y.aliados.length ? `<span class="pill">🤝 ${y.aliados.map((a) => esc(a.nombre)).join(", ")}</span>` : ""}</div>
    ${v.zonasCerradas.includes(y.zona) && y.vivo ? `<p class="aviso">⚠️ Estás en una zona cerrada: perdés ${v.danoZonaCerrada} de vida por turno si te quedás.</p>` : ""}
    ${v.dueloHoy && est.fase === "eligiendo" ? '<p class="aviso">⚔️ Duelo final: los dos últimos están en la Cornucopia y se enfrentarán hoy.</p>' : ""}
    ${est.fase === "eligiendo" || est.fase === "resumen" ? (v.tormentaHoy ? '<p class="mut">⛈️ Tormenta: solo la cueva protege.</p>' : "") + (v.banqueteHoy ? '<p class="mut">🍖 Banquete en la Cornucopia.</p>' : "") : ""}</div>`;
  statsPrev = { vida: y.vida, hambre: y.hambre, sed: y.sed, energia: y.energia };
  const hoy = `<div class="carta"><h2>Tu día</h2><div class="cronica">${lineas(est.eventosDia)}</div></div>`;

  let cuerpo = "", confirmar = "";
  if (est.fase === "fin") {
    const gane = v.ganador === y.id;
    cuerpo = `<div class="carta ${gane ? "dorado" : ""}" style="text-align:center"><div style="font-size:54px">${gane ? "🏆" : v.ganador ? "🏁" : "💀"}</div>
      <h3 class="logo-titulo" style="font-size:26px">${gane ? "¡Ganaste los Juegos!" : v.ganador ? "Los Juegos terminaron" : "Nadie sobrevivió"}</h3></div>${hoy}`;
  } else if (est.fase === "resumen") {
    cuerpo = `<div class="carta"><h2>Lo que pasó</h2><div class="cronica">${lineas(est.eventosDia)}</div></div>
      <div class="carta"><p>${y.vivo ? "Tomate tu tiempo para leer." : "Mirá la pantalla grande para seguir los Juegos."}</p>
      <p class="mut">Cuando el host avance empieza el día ${v.dia}.</p></div>`;
  } else if (!y.vivo) {
    cuerpo = `<div class="carta" style="text-align:center"><div style="font-size:46px">✝</div><h3 class="logo-titulo" style="font-size:24px">Caíste</h3><p>Mirá la pantalla grande para seguir los Juegos.</p></div>`;
  } else if (est.fase === "eligiendo") {
    if (est.respondio) cuerpo = `<div class="carta" style="text-align:center"><div style="font-size:40px">✅</div><h3>Decisión enviada</h3><p>Esperando a los demás… <span class="mut">(podés cambiarla)</span></p><button class="sec" id="cambiar">Cambiar</button></div>`;
    else {
      const aliadosCard = est.aliadosDecidieron && est.aliadosDecidieron.length
        ? `<div class="carta"><h2>Tus aliados ya decidieron</h2>${est.aliadosDecidieron.map((a) =>
          `<p style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">${avatar(a.nombre)}<span><b>${esc(a.nombre)}</b>: ${ACCIONES[a.accion][0]} ${ACCIONES[a.accion][1]} · ${ZONAS[a.zona]}</span>
          <button class="sec" style="width:auto;padding:7px 12px;font-size:14px" data-ir="${a.zona}">Ir con ${esc(a.nombre)}</button></p>`).join("")}</div>` : "";
      const oferta = y.ofertasArma.length ? `<div class="carta"><h2>Encontraste ${y.ofertasArma.length === 1 ? "un arma" : "armas"}</h2>
        <p>Solo podés llevar una. ¿Cuál te quedás?</p>
        <div class="opciones"><button class="sec ${!sel.arma ? "sel" : ""}" data-arma="">Mantener ${ARMAS[y.arma] || "la actual"}</button>
        ${y.ofertasArma.map((a) => `<button class="sec ${sel.arma === a ? "sel" : ""}" data-arma="${a}">Cambiar por ${ARMAS[a]}</button>`).join("")}</div></div>` : "";
      const objetos = [...y.inventario.map((i, n) => ({ k: `${i}#${n}`, t: ITEMS[i] })), ...y.provisiones.map((p) => ({ k: p.uid, t: provisionTxt(p) }))];
      const mochila = objetos.length ? `<div class="carta"><h2>Tu mochila (${y.mochila.usados}/${y.mochila.max})</h2>
        <p class="mut" style="margin-top:0">Tocá lo que quieras usar hoy (se usa antes de actuar).</p>
        <div class="mochila">${objetos.map((o) => `<button class="sec ${sel.usar.includes(o.k) ? "sel" : ""}" data-u="${esc(o.k)}">${o.t}</button>`).join("")}</div></div>` : "";
      const dondeHtml = v.dueloHoy
        ? '<p class="mut">Los Vigilantes te llevaron a la Cornucopia: hoy no podés moverte.</p>'
        : `<h2>¿Dónde?</h2>${mapaHtml({ cerradas: v.zonasCerradas, actual: y.zona, sel: sel.zona || y.zona, interactivo: true })}
           ${v.zonasCerradas.length ? `<p class="mut">Las zonas en rojo están cerradas: perdés ${v.danoZonaCerrada} de vida por cada turno que pases ahí.</p>` : ""}`;
      cuerpo = aliadosCard + oferta + mochila + `<h2>¿Qué hacés hoy?</h2><div class="acciones">${Object.entries(ACCIONES).map(([k, [i, t]]) =>
        `<button class="sec acc ${sel.accion === k ? "sel" : ""}" data-a="${k}"><span class="ico">${i}</span><b>${t}</b><small>${HINTS[k]}</small></button>`).join("")}</div>${dondeHtml}`;
      confirmar = `<div class="barra-confirmar"><button id="ok" ${sel.accion ? "" : "disabled"}>${sel.accion ? "Confirmar decisión" : "Elegí una acción"}</button></div>`;
    }
  } else if (est.fase === "hallazgos") {
    if (!est.participa) cuerpo = hoy + `<div class="carta" style="text-align:center"><h3>Otros revisan lo que encontraron…</h3><p>Esperando…</p></div>`;
    else if (est.respondio) cuerpo = hoy + `<div class="carta" style="text-align:center"><h3>Decisión enviada</h3><p>Esperando a los demás…</p></div>`;
    else {
      const f = y.hallazgo, llena = y.mochila.usados >= y.mochila.max;
      cuerpo = `<div class="carta objeto"><h2>¡Encontraste algo!</h2><div class="gran">${f.tipo === "agua" ? "💧" : "🍎"}</div><h3>${esc(f.nombre.charAt(0).toUpperCase() + f.nombre.slice(1))}</h3>
        <span class="senal ${f.senal === "sospechosa" ? "rara" : "sana"}">🔍 ${f.senal === "sospechosa" ? "Algo en su aspecto no termina de cerrar." : "Se ve en buen estado."}</span>
        <p class="mut">La señal ayuda, pero no es perfecta.${llena ? " Tu mochila está llena: no podés guardarlo." : ""}</p></div>
        <div class="opciones"><button data-h="comer"><span class="ico">${f.tipo === "agua" ? "💧" : "🍽️"}</span><span>${f.tipo === "agua" ? "Beber ahora" : "Comer ahora"}</span></button>
        <button class="sec" data-h="guardar" ${llena ? "disabled" : ""}><span class="ico">🎒</span><span>Guardar para después</span></button>
        <button class="sec" data-h="tirar"><span class="ico">🗑️</span><span>Tirar</span></button></div>` + hoy;
    }
  } else if (est.fase === "encuentros") {
    // Etapa aparte: primero ves cómo te fue en tu día, y recién ahí decidís qué hacer con el otro.
    if (!est.participa) cuerpo = hoy + `<div class="carta" style="text-align:center"><h3>Otros se cruzan…</h3><p>Esperando el resumen del día.</p></div>`;
    else if (est.respondio) cuerpo = hoy + `<div class="carta" style="text-align:center"><h3>Decisión enviada</h3><p>Esperando al otro jugador…</p></div>`;
    else {
      const e = v.encuentro;
      cuerpo = hoy + `<div class="carta"><h2 style="text-align:center">${e.duelo ? "⚔️ ¡Duelo final!" : "¡Encuentro!"}</h2>
        ${e.duelo ? '<p style="text-align:center">Quedan solo dos. Los Vigilantes los reunieron en la Cornucopia: solo uno saldrá vivo.</p>' : ""}
        <div class="vs"><div class="lado izq">${avatar(y.nombre, "grande")}<b>Vos</b><small>${y.arma ? ARMAS[y.arma] : "Sin arma"}</small></div><div class="vs-txt">VS</div>
        <div class="lado der">${avatar(e.con.nombre, "grande")}<b>${esc(e.con.nombre)}</b><small>${e.con.arma ? "Lleva " + ARMAS[e.con.arma] : "Va sin arma"}</small></div></div>
        <p style="text-align:center" class="mut">En ${ZONAS[e.zona]}${e.aliados ? " · es tu aliado" : ""}. ¿Qué hacés?</p></div>
        <div class="opciones">${e.opciones.map((o) => `<button class="sec" data-o="${o}"><span class="ico">${OPCIONES[o][0]}</span><span>${OPCIONES[o][1]}<small>${OPCIONES[o][2]}</small></span></button>`).join("")}</div>`;
    }
  }

  const previos = Object.keys(historial).map(Number).filter((d) => !((est.fase === "resumen" || est.fase === "fin") && d === est.diaResumen))
    .sort((a, b) => b - a).slice(0, 4);
  const anteriores = previos.length ? `<h2>Días anteriores</h2>${previos.map((d) => `<details data-k="dia${d}"><summary>Día ${d}</summary><div class="carta cronica">${lineas(historial[d])}</div></details>`).join("")}` : "";
  const reglasHtml = `<details data-k="reglas" style="margin-top:14px"><summary>📖 Cómo se juega</summary><div class="carta tuto">${paginasTutorial().map((p) => `<h3>${p.t}</h3>${p.h}`).join("")}</div></details>`;
  app.classList.toggle("anim", nueva);
  app.innerHTML = cab + cuerpo + anteriores + reglasHtml + confirmar;
  app.querySelectorAll("details[data-k]").forEach((d) => {
    d.open = abiertos.has(d.dataset.k);
    d.addEventListener("toggle", () => { if (d.open) abiertos.add(d.dataset.k); else abiertos.delete(d.dataset.k); });
  });

  app.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => { sel.accion = b.dataset.a; renderJugador(); }));
  app.querySelectorAll("[data-arma]").forEach((b) => (b.onclick = () => { sel.arma = b.dataset.arma || null; renderJugador(); }));
  app.querySelectorAll("[data-u]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.u;
    sel.usar = sel.usar.includes(k) ? sel.usar.filter((x) => x !== k) : [...sel.usar, k];
    renderJugador();
  }));
  app.querySelectorAll("[data-ir]").forEach((b) => (b.onclick = () => { sel.zona = b.dataset.ir; renderJugador(); }));
  app.querySelectorAll("[data-h]").forEach((b) => (b.onclick = () => socket.emit("jugador:hallazgo", { token: sesion.token, opcion: b.dataset.h })));
  app.querySelectorAll("[data-z]").forEach((b) => (b.onclick = () => { sel.zona = b.dataset.z; renderJugador(); }));
  const ok = document.getElementById("ok");
  if (ok) ok.onclick = () => {
    socket.emit("jugador:decidir", { token: sesion.token, accion: sel.accion, zonaDestino: sel.zona || undefined, armaElegida: sel.arma || undefined, usar: sel.usar.map((k) => k.replace(/#\d+$/, "")) });
    sel = nuevaSel();
  };
  const cambiar = document.getElementById("cambiar");
  if (cambiar) cambiar.onclick = () => { est.respondio = false; renderJugador(); };
  app.querySelectorAll("[data-o]").forEach((b) => (b.onclick = () => socket.emit("jugador:encuentro", { token: sesion.token, opcion: b.dataset.o })));
}

// ───────────────────────── Sonidos (sintetizados, sin archivos) ─────────────────────────
const audio = { on: localStorage.getItem("hg_sonido") === "1", ctx: null };
function ctxAudio() {
  if (!audio.ctx) { const C = window.AudioContext || window.webkitAudioContext; if (C) audio.ctx = new C(); }
  if (audio.ctx && audio.ctx.resume) audio.ctx.resume();
  return audio.ctx;
}
function ruido(ctx, seg) {
  const n = Math.floor(ctx.sampleRate * seg), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const s = ctx.createBufferSource(); s.buffer = buf; return s;
}
function tono(ctx, t, f0, f1, dur, vol, tipo = "sine") {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = tipo; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + dur + 0.05);
}
function sonar(tipo) {
  if (!audio.on) return;
  try {
    const ctx = ctxAudio(); if (!ctx) return;
    const t = ctx.currentTime;
    const golpeRuido = (dur, f0, f1, vol) => {
      const r = ruido(ctx, dur), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = "lowpass"; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      r.connect(f); f.connect(g); g.connect(ctx.destination); r.start(t);
    };
    if (tipo === "boom") { golpeRuido(1.3, 1000, 60, 0.9); tono(ctx, t, 110, 28, 1.0, 0.9); }
    else if (tipo === "trueno") { golpeRuido(2.6, 500, 50, 0.8); tono(ctx, t + 0.2, 70, 30, 1.8, 0.5); }
    else if (tipo === "sello") { tono(ctx, t, 90, 35, 0.5, 0.9); golpeRuido(0.25, 3000, 400, 0.5); tono(ctx, t + 0.05, 520, 300, 0.7, 0.18, "square"); }
    else if (tipo === "gong") { [[180, 0.5], [271, 0.35], [402, 0.25], [655, 0.15]].forEach(([f, v]) => tono(ctx, t, f, f * 0.98, 3.2, v)); }
    else if (tipo === "fanfarria") { [392, 494, 587, 784, 988].forEach((f, i) => tono(ctx, t + i * 0.2, f, f, 0.9, 0.25, "sawtooth")); }
  } catch (e) { /* el sonido es opcional */ }
}

// ───────────────────────── Host (pantalla grande) ─────────────────────────
let hostSesion = JSON.parse(localStorage.getItem("hg_host") || "null"), unirse = null, ultimoHost = null;
let recapDia = null, recapCtl = null, diaHostPrev = 0;
const CANCELADO = Symbol("cancelado");

function rosterHtml(h) {
  return `<div class="roster">${h.roster.map((r) => {
    const marca = !r.vivo ? "☠" : r.listo === true ? "✅" : r.conectado === false ? "📵" : r.listo === false ? "⏳" : "";
    return `<div class="jug ${!r.vivo ? "muerto" : ""} ${r.listo === true ? "listo" : ""}">${avatar(r.nombre)}<span class="nombre">${esc(r.nombre)}</span><span class="est">${marca}</span></div>`;
  }).join("")}</div>`;
}
const topHost = (titulo, h) => `<div class="top"><div style="display:flex;align-items:center;gap:16px">${LLAMA}<div class="dia">${titulo}</div></div><span class="pill">👥 ${h.vivos} / ${h.total}</span></div>`;
const plural = (n, uno, varios) => (n === 1 ? uno : varios);

function novedadesHtml(r) {
  const p = [];
  if (r.zonaCerrada) p.push(`<span class="pill mal">⚠️ Se cierra ${ZONAS[r.zonaCerrada]}</span>`);
  if (r.tormenta) p.push('<span class="pill">⛈️ Tormenta</span>');
  if (r.banquete) p.push('<span class="pill">🍖 Banquete</span>');
  if (r.duelo) p.push('<span class="pill mal">⚔️ Duelo final</span>');
  return p.length ? `<div class="pills" style="margin:0 0 6px">${p.join("")}</div>` : "";
}
function rumoresTiles(s) {
  const def = [["encuentros", "🧭", "cruce", "cruces"], ["peleas", "⚔️", "pelea", "peleas"], ["alianzas", "🤝", "alianza", "alianzas"], ["traiciones", "🗡️", "traición", "traiciones"]];
  return def.filter(([k]) => s[k] > 0).map(([k, ico, uno, varios]) => ({ k, n: s[k], ico, nom: plural(s[k], uno, varios) }));
}

function renderHost(h) {
  ultimoHost = h;
  if (h.fase === "lobby") return renderLobbyHost(h);

  // Resumen / fin: primero la secuencia animada (una vez por día), después la vista fija.
  if ((h.fase === "resumen" || h.fase === "fin") && recapDia !== h.fase + h.diaResumen) {
    if (!recapCtl) reproducirRecap(h);
    return;
  }
  if (recapCtl) return;

  if (h.fase === "resumen") return renderResumenHost(h);
  if (h.fase === "fin") return renderFinHost(h);

  if (h.fase === "eligiendo" && h.dia !== diaHostPrev) {
    velo(`<small>Amanece en la arena</small><b>Día ${h.dia}</b>`, "splash-dia", 2400);
    if (h.dia === 1) sonar("gong");
  }
  diaHostPrev = h.dia;

  const decididos = h.roster.filter((r) => r.listo === true).length, vivos = h.roster.filter((r) => r.vivo).length;
  const estado = h.fase === "eligiendo"
    ? `<p class="mut">Eligiendo qué hacer: <b>${decididos} de ${vivos}</b> listos</p>${rosterHtml(h)}`
    : `<p class="mut">${h.fase === "hallazgos" ? `🔍 ${h.enHallazgo} jugadores revisan lo que encontraron…` : `⚔️ ${h.enEncuentro} jugadores frente a frente…`}</p>
       <p>${h.pendientes.length ? "Faltan decidir: " + h.pendientes.map((n) => `<span class="pill">⏳ ${esc(n)}</span>`).join(" ") : "Todos listos."}</p>${rosterHtml({ roster: h.roster.map((r) => ({ ...r, listo: undefined })) })}`;
  app.className = "";
  app.innerHTML = `${topHost(`Día ${h.dia}`, h)}${h.duelo ? '<p class="aviso" style="font-size:24px;text-align:center">⚔️ ¡Duelo final! Solo uno saldrá vivo de la Cornucopia.</p>' : ""}
    <div class="tablero"><section class="carta"><h2>La arena</h2>${mapaHtml({ cerradas: h.zonasCerradas, grande: true })}</section>
    <section class="carta"><h2>Participantes</h2>${estado}
    <button class="sec btn-host" id="forzar">⏭ Forzar avance</button>
    <p class="mut">El juego avanza solo cuando decidieron todos los conectados. 📵 = sin conexión. Forzar avance: quien no decidió queda con la opción por defecto (descansar / huir / seguir leal / guardar).</p>
    <h2>Crónica</h2><div class="cronica">${lineas(h.feed.slice(0, 5))}</div></section></div>`;
  document.getElementById("forzar").onclick = () => socket.emit("host:forzar", h.codigo);
}

function renderLobbyHost(h) {
  app.className = "";
  app.innerHTML = `<div class="lobby-host"><div>${marca("").replace('class="logo-titulo"', 'class="logo-titulo logo-grande"')}
    <p class="sub">Una arena. Un vencedor.</p>
    <div class="carta"><p class="mut" style="text-align:center">Entrá desde el celular a <b>${esc(unirse?.url || "")}</b> o escaneá el QR</p>
    <div class="big">${esc(h.codigo)}</div>${unirse ? `<img class="qr" src="${unirse.qr}" alt="QR">` : ""}
    ${unirse?.advertenciaLocal ? '<p class="err">Abrí esta página con la IP de tu PC para que los celulares puedan entrar.</p>' : ""}</div></div>
    <div class="carta"><h2>En la arena (${h.nombres.length})</h2><div class="roster">${h.nombres.map((n) => `<div class="jug">${avatar(n)}<span class="nombre">${esc(n)}</span></div>`).join("") || '<p class="mut">Nadie todavía…</p>'}</div>
    <div class="fila-btn"><button class="sec" id="b1">🤖 +1 bot</button><button class="sec" id="b3">🤖 +3 bots</button></div>
    <button class="sec" id="bq" style="margin-top:12px">Quitar bots</button>
    <button class="btn-host" id="go" ${h.nombres.length < 2 ? "disabled" : ""}>Empezar los Juegos</button></div></div>`;
  document.getElementById("go").onclick = () => { sonar("gong"); socket.emit("host:iniciar", h.codigo); };
  document.getElementById("b1").onclick = () => socket.emit("host:bots", { codigo: h.codigo, accion: "agregar", n: 1 });
  document.getElementById("b3").onclick = () => socket.emit("host:bots", { codigo: h.codigo, accion: "agregar", n: 3 });
  document.getElementById("bq").onclick = () => socket.emit("host:bots", { codigo: h.codigo, accion: "quitar" });
}

function renderResumenHost(h) {
  const r = h.recap, tiles = rumoresTiles(r.stats);
  app.className = "";
  app.innerHTML = `${topHost(`Resumen del día ${h.diaResumen}`, h)}
    <div class="tablero"><section class="carta"><h2>Los caídos</h2>
    ${r.caidos.length ? `<div class="roster">${r.caidos.map((n) => `<div class="jug muerto" style="opacity:1;filter:none">${avatar(n)}<span class="nombre">${esc(n)}</span><span class="est">✝</span></div>`).join("")}</div>` : '<p class="mut">Hoy nadie cayó.</p>'}
    ${novedadesHtml(r) ? `<h2>Mañana en la arena</h2>${novedadesHtml(r)}` : ""}
    ${tiles.length ? `<h2>Rumores (sin nombres)</h2><div class="tiles" style="justify-content:flex-start;margin-top:8px">${tiles.map((t) => `<div class="tile" style="animation:none;min-width:130px;padding:12px"><b style="font-size:54px">${t.n}</b><span>${t.ico} ${t.nom}</span></div>`).join("")}</div>` : ""}
    <h2>Hechos del día</h2><div class="cronica">${lineas(h.hoy)}</div></section>
    <section class="carta"><h2>La arena</h2>${mapaHtml({ cerradas: h.zonasCerradas, grande: true })}
    <div class="dato-grande" style="margin-top:14px">${h.vivos}<small>de ${h.total} siguen en pie</small></div>
    <h2>Participantes</h2>${rosterHtml(h)}
    <button class="btn-host" id="sig">▶ Siguiente día (${h.dia})</button>
    <button class="sec" id="repetir" style="margin-top:10px">↻ Repetir resumen</button>
    <p class="mut">Los jugadores ven su propio resumen en el celular. Avanzá cuando todos hayan leído.</p></section></div>`;
  document.getElementById("sig").onclick = () => socket.emit("host:siguiente", h.codigo);
  document.getElementById("repetir").onclick = () => { recapDia = null; renderHost(h); };
}

function renderFinHost(h) {
  app.className = "";
  app.innerHTML = `${topHost("Fin de los Juegos", h)}<div class="tablero"><section class="carta" style="text-align:center">
    ${h.ganador ? `<div style="display:flex;justify-content:center;margin:10px 0" class="dorado">${avatar(h.ganador, "xl")}</div><div class="logo-titulo" style="font-size:54px">Gana ${esc(h.ganador)}</div>`
      : '<div style="font-size:80px">💀</div><div class="logo-titulo" style="font-size:44px">Nadie sobrevivió</div>'}
    <button class="sec" id="repetir" style="margin-top:20px">↻ Repetir el final</button></section>
    <section class="carta"><h2>Participantes</h2>${rosterHtml(h)}<h2>Último día</h2><div class="cronica">${lineas(h.hoy)}</div></section></div>`;
  document.getElementById("repetir").onclick = () => { recapDia = null; renderHost(h); };
}

/** Resumen del día como una secuencia de escenas. Anónimo: solo caídos (sin causa), novedades de la arena y conteos sin nombres. */
async function reproducirRecap(h) {
  const r = h.recap, esFin = h.fase === "fin", clave = h.fase + h.diaResumen;
  const ctl = { cancelado: false, despertadores: new Set() };
  recapCtl = ctl;
  const escena = document.createElement("div");
  escena.className = "escena";
  document.body.appendChild(escena);
  const dormir = (ms) => new Promise((res) => {
    const t = setTimeout(() => { ctl.despertadores.delete(fin); res(); }, ms * VEL);
    const fin = () => { clearTimeout(t); res(); };
    ctl.despertadores.add(fin);
  });
  const chequear = () => { if (ctl.cancelado) throw CANCELADO; };
  const mostrar = async (html, ms, clase = "") => {
    chequear();
    escena.className = `escena ${clase}`;
    escena.innerHTML = `${html}<button class="saltar" id="saltar">Saltar ▸▸</button>`;
    escena.querySelector("#saltar").onclick = () => { ctl.cancelado = true; ctl.despertadores.forEach((f) => f()); };
    await dormir(ms);
    chequear();
  };
  const contar = async (el, hasta) => { for (let i = 1; i <= hasta; i++) { chequear(); el.textContent = i; await dormir(260); } };

  try {
    sonar("gong");
    await mostrar(`<div class="titulo-escena"><small>${esFin ? "Último día" : "Resumen"}</small><h1>Día ${h.diaResumen}</h1></div>`, 2200);

    if (r.caidos.length) {
      await mostrar('<p class="susurro">Esta noche, en el cielo…</p>', 1600, "cielo");
      for (let i = 0; i < r.caidos.length; i++) {
        sonar("boom");
        await mostrar(`<div class="flash"></div><div class="proyeccion"><div class="haz"></div>${avatar(r.caidos[i], "xl")}<h2 class="nombre-caido">${esc(r.caidos[i])}</h2><div class="cruz">✝</div></div>
          <div class="contador">${i + 1} / ${r.caidos.length}</div>`, 2600, "cielo sacude");
      }
    } else {
      await mostrar("<h2>El cielo amaneció en silencio</h2><p>Hoy nadie cayó.</p>", 2400, "cielo");
    }

    if (r.zonaCerrada) {
      sonar("sello");
      await mostrar(`<div class="sello">Zona cerrada</div><p style="font-size:28px;color:#ffb9b3;margin:18px 0 0">${esc(ZONAS[r.zonaCerrada])} — desde mañana, quien se quede ahí sufrirá.</p>${mapaHtml({ cerradas: h.zonasCerradas, nueva: r.zonaCerrada })}`, 3600, "alerta");
    }
    if (r.tormenta) { sonar("trueno"); await mostrar('<div class="gran">⛈️</div><h2>Se desata una tormenta</h2><p>Solo la cueva protege.</p>', 3400, "tormenta"); }
    if (r.banquete) { sonar("gong"); await mostrar('<div class="gran">🍖</div><h2>Banquete en la Cornucopia</h2><p>Quien se acerque se lleva un premio… y quizás un enemigo.</p>', 3200, "banquete"); }
    if (r.duelo) {
      sonar("gong");
      await mostrar(`<h2>Duelo final</h2><div class="vs"><div class="lado izq">${avatar(r.duelo.a, "xl")}<b>${esc(r.duelo.a)}</b></div><div class="vs-txt">VS</div><div class="lado der">${avatar(r.duelo.b, "xl")}<b>${esc(r.duelo.b)}</b></div></div>
        <p>Mañana, en la Cornucopia, solo uno saldrá vivo.</p>`, 4200, "duelo");
    }

    const tiles = rumoresTiles(r.stats);
    if (tiles.length && !esFin) {
      await mostrar(`<div class="rumores"><h2>Rumores de la arena</h2><p>Se escucharon cosas… pero nadie sabe de quién.</p>
        <div class="tiles">${tiles.map((t, i) => `<div class="tile" style="animation-delay:${i * 0.25}s"><b data-n="${t.n}">0</b><span>${t.ico} ${t.nom}</span></div>`).join("")}</div></div>`, 700, "");
      await Promise.all([...escena.querySelectorAll("[data-n]")].map((el) => contar(el, Number(el.dataset.n))));
      await dormir(1800); chequear();
    }

    if (esFin) {
      if (h.ganador) {
        sonar("fanfarria");
        const chispas = Array.from({ length: 22 }, () => `<i style="--x:${Math.random() * 100}%;--d:${4 + Math.random() * 4}s;--r:${Math.random() * 3}s"></i>`).join("");
        await mostrar(`<div class="chispas">${chispas}</div><small>El vencedor</small>${avatar(h.ganador, "xl")}<h1>${esc(h.ganador)}</h1>`, 6500, "victoria");
      } else await mostrar("<h2>Nadie sobrevivió</h2><p>La arena se quedó sin vencedor.</p>", 4200, "cielo");
    } else {
      const antes = h.vivos + r.caidos.length;
      await mostrar(`<div class="quedan"><small>Quedan</small><b id="nq">${antes}</b><span>de ${h.total} participantes</span></div>`, 900);
      for (let n = antes - 1; n >= h.vivos; n--) {
        await dormir(700); chequear();
        const el = escena.querySelector("#nq"); el.textContent = n;
      }
      await dormir(1700); chequear();
    }
  } catch (e) {
    if (e !== CANCELADO) console.error(e);
  }
  escena.remove();
  recapCtl = null;
  recapDia = clave;
  if (ultimoHost) renderHost(ultimoHost);
}

if (esHost) {
  const brasas = Array.from({ length: 20 }, () => `<i style="--x:${Math.random() * 100}%;--s:${2 + Math.random() * 4}px;--d:${7 + Math.random() * 9}s;--r:${-Math.random() * 14}s"></i>`).join("");
  document.body.insertAdjacentHTML("afterbegin", `<div class="brasas">${brasas}</div>`);
  document.body.insertAdjacentHTML("beforeend", '<div class="ctl"><button class="sec" id="snd"></button><button class="sec" id="fs">⛶ Pantalla completa</button></div>');
  const pintar = () => { document.getElementById("snd").textContent = audio.on ? "🔊 Sonido: sí" : "🔇 Sonido: no"; };
  pintar();
  document.getElementById("snd").onclick = () => {
    audio.on = !audio.on;
    localStorage.setItem("hg_sonido", audio.on ? "1" : "0");
    if (audio.on) { ctxAudio(); sonar("sello"); }
    pintar();
  };
  document.getElementById("fs").onclick = () => { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen(); };
}

// ───────────────────────── Conexión ─────────────────────────
socket.on("connect", () => {
  if (esHost) {
    const alta = (r) => { unirse = r; hostSesion = { codigo: r.codigo, hostToken: r.hostToken }; localStorage.setItem("hg_host", JSON.stringify(hostSesion)); };
    if (hostSesion) socket.emit("host:reconectar", hostSesion, (r) => (r.ok ? alta(r) : socket.emit("host:crear", location.origin, alta)));
    else socket.emit("host:crear", location.origin, alta);
  } else if (sesion) {
    socket.emit("jugador:unirse", sesion, (r) => { if (!r.ok) { sesion = null; localStorage.removeItem("hg_sesion"); vistaUnirse(r.error); } });
  } else vistaUnirse();
});
socket.on("estado", (e) => {
  est = e;
  if (e.reglas) { reglas = { ...REGLAS_DEF, ...e.reglas }; construirArmas(); }
  if ((e.fase === "resumen" || e.fase === "fin") && e.eventosDia) historial[e.diaResumen] = e.eventosDia;
  if (e.fase !== "eligiendo") sel = nuevaSel();
  renderJugador();
});
socket.on("host:estado", (h) => renderHost(h));
