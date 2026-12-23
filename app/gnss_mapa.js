// gnss_mapa.js — Separador GNSS: mapa de satélite (mosaicos da Esri) com as sessões (●) e as estações de referência
// (▲ RBMC verde, ReNEP azul). Roda = zoom, arrastar = deslocar, clicar numa estação = marcá-la/desmarcá-la.
// Contas em gnss_geo.js. Expõe window.GNSS_MAPA.criar(elemento, {aoClicarEstacao}) → {definir, enquadrar}.
(function () {
  "use strict";
  const G = window.GNSS_GEO;
  const URL_SAT = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  const CREDITO = "Imagens © Esri, Maxar, Earthstar Geographics";
  const COR = { RBMC: "#4cd07d", ReNEP: "#5fb4ff" };

  function criar(caixa, opcoes = {}) {
    const tela = document.createElement("canvas");
    tela.className = "gnss-mapa-tela";
    caixa.appendChild(tela);
    const ctx = tela.getContext("2d");
    const v = { cx: 0.5, cy: 0.5, zoom: 2 };
    let dados = { sessoes: [], estacoes: [], marcadas: new Set(), atual: null };
    let W = 0, H = 0, pedido = false;
    const cache = new Map();

    const px = () => 256 * 2 ** v.zoom;
    const aEcra = (lon, lat) => { const [x, y] = G.lonlatParaMundo(lon, lat); return [(x - v.cx) * px() + W / 2, (y - v.cy) * px() + H / 2]; };

    function mosaico(z, x, y) {
      const n = 2 ** z, chave = `${z}/${x}/${y}`;
      if (cache.has(chave)) return cache.get(chave);
      const m = new Image();
      m.crossOrigin = "anonymous";
      m.onload = desenhar;
      m.onerror = () => { m.falhou = true; };
      m.src = URL_SAT(z, ((x % n) + n) % n, y);
      cache.set(chave, m);
      if (cache.size > 600) cache.delete(cache.keys().next().value);
      return m;
    }

    function desenhar() {
      if (pedido) return;
      pedido = true;
      requestAnimationFrame(() => {
        pedido = false;
        const dpr = window.devicePixelRatio || 1;
        W = caixa.clientWidth; H = caixa.clientHeight;
        if (tela.width !== Math.round(W * dpr) || tela.height !== Math.round(H * dpr)) {
          tela.width = Math.round(W * dpr); tela.height = Math.round(H * dpr);
          tela.style.width = W + "px"; tela.style.height = H + "px";
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = "#12161a"; ctx.fillRect(0, 0, W, H);
        // fundo
        const tz = Math.max(0, Math.min(19, Math.round(v.zoom))), n = 2 ** tz, lado = 256 * 2 ** (v.zoom - tz);
        const x0 = v.cx * n - W / 2 / lado, y0 = v.cy * n - H / 2 / lado;
        for (let ty = Math.max(0, Math.floor(y0)); ty <= Math.min(n - 1, Math.floor(y0 + H / lado)); ty++)
          for (let tx = Math.floor(x0); tx <= Math.floor(x0 + W / lado); tx++) {
            const m = mosaico(tz, tx, ty);
            if (m.complete && !m.falhou && m.naturalWidth) ctx.drawImage(m, (tx - x0) * lado, (ty - y0) * lado, lado + 0.5, lado + 0.5);
          }
        // vetores da rede de bases (com o contorno escuro, para se verem sobre a imagem)
        for (const l of dados.ligacoes || []) {
          const a = aEcra(...l.de), b = aEcra(...l.para);
          for (const [cor, larg] of [["rgba(0,0,0,.7)", l.larga ? 6 : 4], [l.cor, l.larga ? 3 : 1.5]]) {
            ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b);
            ctx.setLineDash(l.tracejada ? [8, 6] : []); ctx.lineWidth = larg; ctx.strokeStyle = cor; ctx.stroke();
          }
        }
        ctx.setLineDash([]);
        // estações
        ctx.font = "12px system-ui, sans-serif";
        ctx.textBaseline = "middle";
        for (const e of dados.estacoes) {
          const [x, y] = aEcra(e.lon, e.lat);
          if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue;
          const marcada = dados.marcadas.has(`${e.rede}:${e.codigo}`);
          ctx.beginPath(); ctx.moveTo(x, y - 9); ctx.lineTo(x + 8, y + 6); ctx.lineTo(x - 8, y + 6); ctx.closePath();
          ctx.fillStyle = marcada ? COR[e.rede] : "rgba(20,24,28,.75)";
          ctx.strokeStyle = COR[e.rede]; ctx.lineWidth = 2;
          ctx.fill(); ctx.stroke();
          ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.8)"; ctx.strokeText(e.codigo, x + 11, y);
          ctx.fillStyle = "#fff"; ctx.fillText(e.codigo, x + 11, y);
        }
        // sessões
        for (const s of dados.sessoes) {
          const c = s.cabecalho || {};
          if (c.lat == null) continue;
          const [x, y] = aEcra(c.lon, c.lat), atual = s.id === dados.atual;
          ctx.beginPath(); ctx.arc(x, y, atual ? 7 : 5, 0, 2 * Math.PI);
          ctx.fillStyle = atual ? "#ffd84d" : "#e6e8ea"; ctx.fill();
          ctx.lineWidth = 2; ctx.strokeStyle = "#000"; ctx.stroke();
          ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.8)"; ctx.strokeText(s.nome, x + 10, y);
          ctx.fillStyle = atual ? "#ffd84d" : "#fff"; ctx.fillText(s.nome, x + 10, y);
        }
        ctx.font = "10px system-ui, sans-serif"; ctx.textBaseline = "bottom";
        ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.fillText(CREDITO, 6, H - 4);
      });
    }

    function estacaoEm(mx, my) {
      let melhor = null, dmin = 14;
      for (const e of dados.estacoes) {
        const [x, y] = aEcra(e.lon, e.lat), d = Math.hypot(x - mx, y - my);
        if (d < dmin) { dmin = d; melhor = e; }
      }
      return melhor;
    }

    let arr = null;
    tela.addEventListener("pointerdown", (ev) => { arr = { x: ev.clientX, y: ev.clientY, cx: v.cx, cy: v.cy, moveu: false }; tela.setPointerCapture(ev.pointerId); });
    tela.addEventListener("pointermove", (ev) => {
      if (!arr) {
        const r = tela.getBoundingClientRect();
        tela.style.cursor = estacaoEm(ev.clientX - r.left, ev.clientY - r.top) ? "pointer" : "grab";
        return;
      }
      const dx = ev.clientX - arr.x, dy = ev.clientY - arr.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) arr.moveu = true;
      v.cx = arr.cx - dx / px(); v.cy = arr.cy - dy / px();
      desenhar();
    });
    tela.addEventListener("pointerup", (ev) => {
      if (arr && !arr.moveu && opcoes.aoClicarEstacao) {
        const r = tela.getBoundingClientRect(), e = estacaoEm(ev.clientX - r.left, ev.clientY - r.top);
        if (e) opcoes.aoClicarEstacao(e);
      }
      arr = null;
    });
    tela.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const r = tela.getBoundingClientRect(), mx = ev.clientX - r.left - W / 2, my = ev.clientY - r.top - H / 2;
      const antes = px(), novo = Math.max(1, Math.min(19, v.zoom - Math.sign(ev.deltaY) * 0.5));
      const wx = v.cx + mx / antes, wy = v.cy + my / antes;
      v.zoom = novo;
      v.cx = wx - mx / px(); v.cy = wy - my / px();
      desenhar();
    }, { passive: false });
    new ResizeObserver(desenhar).observe(caixa);

    return {
      definir(d) { dados = { ...dados, ...d }; desenhar(); },
      enquadrar(lonlats) {
        if (!lonlats.length) return;
        const lons = lonlats.map((p) => p[0]), lats = lonlats.map((p) => p[1]);
        Object.assign(v, G.zoomPara([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)],
          caixa.clientWidth || 800, caixa.clientHeight || 600, 0.25, 13));
        desenhar();
      },
      vista: () => ({ ...v }),
    };
  }

  window.GNSS_MAPA = { criar };
})();
