# Motor de Juegos del Hambre

Motor por turnos como funciones puras (sin red, sin UI). Pensado para enchufarlo después a un backend en tiempo real.

## Uso

    npm install
    npm test                 # motor, servidor e interfaz (jsdom); incluye 200 partidas completas con bots
    npm run sim              # 500 partidas de 10 jugadores y estadísticas de balance
    npm run sim -- 2000 25   # 2000 partidas de 25 jugadores
    npm run sim:verbose      # una partida narrada
    npm run empates          # diagnóstico: por qué algunas partidas terminan sin ganador

## Jugar con amigos (misma wifi)

    npm run server           # PORT=3000 (opcional)

1. Abrí `http://localhost:3000/host` en la compu conectada a la tele: muestra código y QR.
2. Cada uno escanea el QR (o entra a la IP que imprime el servidor e ingresa el código), elige nombre y sexo.
3. El host toca "Empezar los Juegos". El día avanza apenas todos deciden o se acaba el timer.

## Tutorial para los jugadores

Apenas un jugador entra a la sala (QR o código) ve, mientras espera que el host inicie, un tutorial de 9 pantallas
("Cómo se juega"). Durante la partida queda disponible al final de su pantalla. Los textos están en `paginasTutorial()`
(`public/index.html`); los números de la arena (daño de zona cerrada, calendario de cierres) los manda el servidor
desde `src/datos.ts`, así que el tutorial no se desactualiza si cambiás el balance.

## Interfaz y animaciones

- `public/estilos.css` (identidad visual: brasas, oro y ceniza, tipografías propias en `public/fonts`), `public/app.js` (pantallas) e `index.html` (cáscara).
- **Celular:** barras de estado animadas, mapa de la arena para elegir zona (las cerradas en rojo), tarjetas de acción, pantalla de "cara a cara" en los encuentros,
  anuncio "Amanece en la arena · Día N", vibración cuando te toca decidir y velo al caer.
- **Pantalla del host:** mapa de la arena, participantes con avatares y estado, y un **resumen animado** de cada día (y del final), con botones *Saltar* y *Repetir resumen*:
  título del día → cielo nocturno con los caídos proyectados uno por uno (solo el nombre, nunca cómo cayeron) → sello de *ZONA CERRADA* sobre el mapa →
  tormenta / banquete / duelo final → "Rumores de la arena" (conteos sin nombres) → "Quedan N".
- **Sonido (opcional):** botón 🔇/🔊 en la esquina del host (cañonazo, gong, trueno, sello, fanfarria; sintetizados, sin archivos). Viene apagado: el navegador exige un clic para permitir audio.
- **Pantalla completa:** botón ⛶ en la esquina del host. Se respeta `prefers-reduced-motion`.
- `src/recap.ts` arma el resumen anónimo que recibe el host; `window.HG_VEL` escala los tiempos de las animaciones (los tests la usan).

## Flujo de un día (sin timers)

1. **Acciones:** cada jugador elige qué hacer, a qué zona ir y qué objetos de la mochila usar. La fase avanza sola cuando decidieron todos los conectados.
   Los aliados ven en tiempo real qué eligió su compañero (acción y zona) y pueden acompañarlo.
   El host ve ✅/⏳/📵 por jugador y puede tocar "Forzar avance": quien no decidió queda con la opción por defecto.
2. **Hallazgos** (solo si alguien halló comida o agua): quien encontró algo elige comer/beber ahora, guardar o tirar. Ve una señal
   imperfecta ("se ve bien" / "algo no cierra"); si estaba en mal estado, envenena. Sin decidir: se guarda.
3. **Encuentros:** quienes se cruzaron deciden qué hacer con el otro (misma regla de avance).
4. **Resumen:** pausa de lectura. Cada celular muestra su propio resumen; el host, los hechos públicos.
5. **Siguiente día:** lo dispara el host.

Un jugador que se desconecta deja de bloquear la fase pasados 15 s (si vuelve a tiempo, puede decidir normalmente).

## Reglas que se tocan en `src/datos.ts`

- **Zonas:** se cierra una zona los días 2, 4, 6 y 8 (`CONFIG.cierre`). Quedarse en una cerrada cuesta 30 de vida por turno.
- **Encuentros:** probabilidad por par de jugadores en la misma zona (`CONFIG.encuentro`, base 30%); más jugadores en la zona = más pares = más cruces.
- **Final:** cuando quedan 2 vivos, el día siguiente es un **duelo final** en la Cornucopia: el cruce es obligatorio y solo se puede atacar.
  El ganador de una pelea nunca muere por el daño de respuesta (queda con ≥1 de vida), y si las peleas del día dejan a uno solo, gana ya (sin pasar por el desgaste nocturno).
- **Combate por golpes:** una ronda dura 4 instantes. Daga: 4 golpes de 10; espada: 2 de 20; hacha: 1 de 40 (puños: 2 de 8). Cada golpe puede fallar
  (70% base, ajustado por energía y heridas). Hay 2 rondas por pelea, +1 gratis para quien ataca por sorpresa o persiguiendo. Cada aliado en la zona suma +25% de daño.
  Las armas tienen el mismo daño esperado por ronda: cambia la varianza (la daga es pareja, el hacha es todo o nada).
- **Armas:** se hallan explorando, en banquetes, en patrocinios o quedándose en la Cornucopia. Se lleva una; las demás quedan como ofertas (varias a la vez)
  y se elige cuál conservar al decidir el día siguiente. En un encuentro se ve el arma del rival.
- **Mochila:** 4 lugares entre objetos sellados (siempre seguros) y provisiones recolectadas. Nada se consume solo.
- **Medicina:** la acción "buscar medicina" puede curar el envenenamiento (o hallar un botiquín). Esconderse recupera muy poca energía,
  pero a veces permite ver (y saber quién es) a quien actúa en tu zona.

## Probar solo con bots

En el lobby del host hay botones "+1 bot", "+3 bots" y "Quitar bots". Entrá desde tu celular, sumá bots y empezá:
los bots responden con una pequeña demora, como si fueran personas. También podés armar una sala solo de bots
para mirar la pantalla del host como espectador.

## Deploy

### Opción A: túnel temporal (1 minuto, sin cuenta de hosting)

    npm run server
    npx cloudflared tunnel --url http://localhost:3000    # (o: ngrok http 3000)

Te da una URL https pública. Abrí `<esa-url>/host`: el QR ya sale con esa URL. Dura mientras tu compu y el túnel estén prendidos.

### Opción B: Render (URL fija, gratis)

1. Subí el proyecto a un repo de GitHub (`git init && git add . && git commit -m "init"` y push; `node_modules` ya está en .gitignore).
2. En render.com: New → Blueprint (lee `render.yaml`) o New → Web Service con
   Build `npm install`, Start `npm start`, Health check `/salud`.
3. Cuando termine el deploy, abrí `https://<tu-app>.onrender.com/host`.

Notas: el plan gratis se duerme tras ~15 min sin tráfico (la primera visita tarda ~1 min en despertar: abrí /host antes de juntar a los amigos),
y las salas viven en memoria, así que un reinicio las borra. Dejá una sola instancia (no escalar horizontalmente).

## API del motor

    crearPartida(jugadores, semilla)          → { partida, eventos }
    resolverAcciones(partida, decisiones)     → { partida, eventos }   // fase "eligiendo" → "encuentros" o día nuevo
    resolverEncuentros(partida, elecciones)   → { partida, eventos }   // fase "encuentros" → día nuevo o "fin"
    vistaPara(partida, jugadorId)             → lo único que se le manda a cada celular
    eventosPara(eventos, jugadorId)           → solo los eventos que ese jugador puede ver

## Dónde tocar el balance

- `src/datos.ts`: CONFIG (números) y TABLAS (resultados de cada acción con pesos por zona).
- `src/bots.ts`: personalidades de los bots usados en la simulación.
- `src/narrador.ts`: textos. Separado del motor a propósito.
