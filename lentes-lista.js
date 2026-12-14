/* Fluxo de lentes "modo lista" (19/10/2026) — Provou Levou.
   Lê config.lista de lentes_fluxo_config: etapas em ordem (perguntas com opções ou receita), cada opção com
   rota (seguir | ir_para | finalizar | so_armacao | aviso), etiqueta (tag) e "exige DNP"; lentes com etiquetas
   e limites de grau. No fim, a lente indicada é a que tem TODAS as etiquetas escolhidas (etiqueta que nenhuma
   lente usa é ignorada) e cujo grau cobre a receita, quando ela foi informada.
   Carregado pelo lentes-<loja>.js quando config.modo === 'lista' (window.__PLL_CFG já vem preenchido). */
(function () {
    'use strict';
    if (window.__PLL_LISTA__) return;
    window.__PLL_LISTA__ = true;

    var PREVIEW = window.BARCH_LENTES_PREVIEW === true || window.PL_LENTES_PREVIEW === true;
    var WEBHOOK_RECEITA = 'https://n8n.segredosdodrop.com/webhook/pl-ler-receita';
    var WEBHOOK_STEP = 'https://n8n.segredosdodrop.com/webhook/pl-lentes-step';
    var CFG = window.__PLL_CFG || {};
    var L = CFG.lista || {};
    var LOJA = window.__PLL_LOJA || 'loja';
    // Medidor de DNP pela câmera (03/11/2026): só liga se a página ou a config apontar o medidor. Desligado = igual antes.
    var MEDIDOR = String(window.PL_MEDIDOR_DNP_URL || (L.medidor_dnp_url || '')).trim();

    /* ---------- utilidades ---------- */
    function esc(v) { var d = document.createElement('div'); d.textContent = String(v == null ? '' : v); return d.innerHTML; }
    // descrição vem do editor (HTML simples): deixa só p, br, b, strong, i, em, u, ul, ol, li, span
    function rico(html) {
        var tpl = document.createElement('template'); tpl.innerHTML = String(html || '');
        (function limpa(no) {
            [].slice.call(no.childNodes).forEach(function (n) {
                if (n.nodeType === 1) {
                    var tag = n.tagName.toLowerCase();
                    if (!/^(p|br|b|strong|i|em|u|ul|ol|li|span)$/.test(tag)) { var t = document.createTextNode(n.textContent); n.parentNode.replaceChild(t, n); return; }
                    [].slice.call(n.attributes).forEach(function (a) { n.removeAttribute(a.name); });
                    limpa(n);
                } else if (n.nodeType !== 3) n.parentNode.removeChild(n);
            });
        })(tpl.content);
        var out = tpl.innerHTML.replace(/<p>(\s|&nbsp;|<br>)*<\/p>/g, '');
        return out;
    }
    function brl(n) { return Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
    function num(v) { if (v === '' || v == null) return null; var n = Number(String(v).replace(',', '.')); return isFinite(n) ? n : null; }
    function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
    function sid() { try { var v = localStorage.getItem('pl_sid'); if (!v) { v = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); localStorage.setItem('pl_sid', v); } return v; } catch (e) { return 'nostore'; } }
    function produtoNome() {
        try { if (window.LS && LS.product && LS.product.name) return String(LS.product.name); } catch (e) {}
        return String((document.querySelector('h1.product-name,h1.product__title,h1') || {}).textContent || document.title).trim();
    }
    function fotoArmacao() {
        var m = document.querySelector('meta[property="og:image"]'); var u = m && m.content || '';
        if (!u) { try { var v = LS.variants && LS.variants[0]; u = v && (v.image_url || '') || ''; } catch (e) {} }
        if (u && u.indexOf('//') === 0) u = 'https:' + u;
        return u;
    }
    function produtoId() { try { return String(LS.product.id || ''); } catch (e) { return ''; } }
    var T = function (k, d) { var t = L.textos || {}; return String(t[k] || '').trim() ? t[k] : d; };
    var V = function (k, d) { var t = L.visual || {}; return String(t[k] || '').trim() ? t[k] : d; };
    var ZAP = String(L.whatsapp || '').replace(/\D/g, '');
    if (ZAP && !/^55/.test(ZAP)) ZAP = '55' + ZAP;

    /* ---------- estado ---------- */
    var st = {};
    function zera() {
        st = { idx: 0, hist: [], sel: {}, rx: { passo: null, metodo: null, dados: {}, arquivos: [], lidos: [], nome: '', zap: '', dnp: null }, ultimo: 'abriu' };
    }
    zera();
    function etapas() { return (L.etapas || []).filter(function (e) { return e && e.ativo !== false; }); }
    function vale(e) {   // etapa só para alguns produtos
        if (e.todos_produtos !== false) return true;
        var ws = String(e.produtos || '').split(',').map(function (s) { return norm(s).trim(); }).filter(Boolean);
        if (!ws.length) return true;
        var n = norm(produtoNome()), id = produtoId();
        return ws.some(function (w) { return w === id || n.indexOf(w) !== -1; });
    }
    function escolhas() {   // na ordem do caminho
        var out = [];
        st.hist.concat([st.idx]).forEach(function (i) { var e = etapas()[i]; if (e && st.sel[e.id]) out.push(st.sel[e.id]); });
        return out;
    }
    function pedeDnp() { return escolhas().some(function (s) { return s.dnp; }); }
    // 11/11/2026 (Lucas, Barch): o medidor pela câmera aparece SÓ no Monofocal e é OPCIONAL.
    // Lente que exige DNP (multifocal etc.) continua como antes: foto do certificado/DNP junto com a receita.
    function medidorOpcional() { return !!MEDIDOR && !pedeDnp() && escolhas().some(function (s) { return /monofocal/i.test(String(s.nome || '')); }); }

    function track(step, detail) {
        st.ultimo = step;
        if (PREVIEW) return;
        try {
            fetch(WEBHOOK_STEP, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ session_id: sid(), loja: LOJA, origin: location.origin, telefone: String(st.rx.zap || '').replace(/\D/g, ''), step: step, produto: produtoNome(), detail: detail || {} }) }).catch(function () {});
        } catch (e) {}
    }

    /* ---------- lente indicada ---------- */
    function olhos(d) {
        var r = [];
        [['od_esf', 'od_cil'], ['oe_esf', 'oe_cil']].forEach(function (k) {
            var e = num(d[k[0]]), c = num(d[k[1]]) || 0;
            if (e == null && !c) return;
            e = e || 0; if (c > 0) { e = e + c; c = -c; }   // cilíndrico positivo: transpõe
            r.push({ esf: e, cil: c });
        });
        return r;
    }
    function indicadas() {
        var lentes = (L.lentes || []).filter(function (l) { return l && l.ativo !== false; });
        var usadas = {}; lentes.forEach(function (l) { (l.tags || []).forEach(function (t) { usadas[t] = 1; }); });
        var tags = escolhas().map(function (s) { return s.tag; }).filter(function (t) { return t && usadas[t]; });
        var d = st.rx.dados || {}, oo = olhos(d), add = num(d.od_add) != null ? num(d.od_add) : num(d.oe_add);
        return lentes.filter(function (l) {
            var tem = {}; (l.tags || []).forEach(function (t) { tem[t] = 1; });
            if (!tags.every(function (t) { return tem[t]; })) return false;
            var ok = true;
            oo.forEach(function (o) {
                var a = num(l.esf_min), b = num(l.esf_max), c1 = num(l.cil_min), c2 = num(l.cil_max);
                if (a != null && o.esf < a - 1e-6) ok = false;
                if (b != null && o.esf > b + 1e-6) ok = false;
                if (c1 != null && o.cil < c1 - 1e-6) ok = false;
                if (c2 != null && o.cil > c2 + 1e-6) ok = false;
            });
            if (add != null && add > 0) { var am = num(l.add_min), ax = num(l.add_max); if (am != null && add < am - 1e-6) ok = false; if (ax != null && add > ax + 1e-6) ok = false; }
            return ok;
        });
    }

    /* ---------- carrinho ---------- */
    function formProduto() { var f = document.querySelector('#product_form,form.js-product-form'); return f && f.querySelector('[name="add_to_cart"]') ? f : null; }
    function compraArmacao() {
        if (PREVIEW) return;
        var src = formProduto(); if (!src) return;
        var f = document.createElement('form'); f.method = 'post'; f.action = src.getAttribute('action') || '/comprar/'; f.style.display = 'none';
        src.querySelectorAll('input,select,textarea').forEach(function (x) {
            if (!x.name || ((x.type === 'radio' || x.type === 'checkbox') && !x.checked)) return;
            var h = document.createElement('input'); h.type = 'hidden'; h.name = x.name; h.value = x.value; f.appendChild(h);
        });
        if (!f.querySelector('[name="quantity"]')) { var q = document.createElement('input'); q.type = 'hidden'; q.name = 'quantity'; q.value = '1'; f.appendChild(q); }
        document.body.appendChild(f); f.submit();
    }
    function propriedades() {
        var p = { 'Armação escolhida': produtoNome() };
        escolhas().forEach(function (s) { p[s.etapa] = s.nome; });
        var d = st.rx.dados || {}, r = [];
        if (st.rx.metodo === 'manual') ['od_esf', 'od_cil', 'od_eixo', 'od_add', 'oe_esf', 'oe_cil', 'oe_eixo', 'oe_add'].forEach(function (k) { if (d[k] !== '' && d[k] != null) r.push(k.toUpperCase().replace('_', ' ') + ' ' + d[k]); });
        if (r.length) p['Receita'] = r.join(' · ');
        if (st.rx.dnp) p['DNP medida pela câmera'] = 'DP ' + n1(st.rx.dnp.dp) + ' · OD ' + n1(st.rx.dnp.od) + ' · OE ' + n1(st.rx.dnp.oe);
        if (st.rx.metodo) p['Receita enviada'] = { manual: 'Digitada', upload: 'Foto anexada', whatsapp: 'Vai enviar pelo WhatsApp', ignorado: 'Pulou' }[st.rx.metodo] || st.rx.metodo;
        return p;
    }
    function addLente(l) {
        if (PREVIEW) return Promise.resolve();
        var body = 'add_to_cart=' + encodeURIComponent(l.produto_id) + '&quantity=1&add_to_cart_enhanced=1';
        if (l.variante_id) body += '&variant_id=' + encodeURIComponent(l.variante_id);
        var p = propriedades(); Object.keys(p).forEach(function (k) { body += '&' + encodeURIComponent('properties[' + k + ']') + '=' + encodeURIComponent(p[k]); });
        return fetch('/comprar/', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' }, body: body })
            .then(function (r) { if (!r.ok) throw new Error('http_' + r.status); return r.json(); }).then(function (r) { if (!r.success) throw new Error('carrinho'); });
    }

    /* ---------- ícones ---------- */
    var IC = {
        voltar: '<svg viewBox="0 0 256 256" width="16" height="16"><path fill="currentColor" d="M224 128a8 8 0 0 1-8 8H59.3l58.4 58.3a8 8 0 0 1-11.4 11.4l-72-72a8 8 0 0 1 0-11.4l72-72a8 8 0 0 1 11.4 11.4L59.3 120H216a8 8 0 0 1 8 8Z"/></svg>',
        relogio: '<svg viewBox="0 0 256 256" width="13" height="13"><path fill="currentColor" d="M128 24a104 104 0 1 0 104 104A104.2 104.2 0 0 0 128 24Zm0 192a88 88 0 1 1 88-88 88.1 88.1 0 0 1-88 88Zm64-88a8 8 0 0 1-8 8h-56a8 8 0 0 1-8-8V72a8 8 0 0 1 16 0v48h48a8 8 0 0 1 8 8Z"/></svg>',
        oculos: '<svg viewBox="0 0 256 256" width="22" height="22"><path fill="currentColor" d="M200 40a8 8 0 0 0 0 16 16 16 0 0 1 16 16v58.1A44 44 0 0 0 145.7 152h-35.4A44 44 0 0 0 40 130.1V72a16 16 0 0 1 16-16 8 8 0 0 0 0-16 32 32 0 0 0-32 32v104a44 44 0 0 0 87.8 4h32.4A44 44 0 0 0 232 176V72a32 32 0 0 0-32-32ZM68 204a28 28 0 1 1 28-28 28 28 0 0 1-28 28Zm120 0a28 28 0 1 1 28-28 28 28 0 0 1-28 28Z"/></svg>',
        fechar: '<svg viewBox="0 0 256 256" width="20" height="20"><path fill="currentColor" d="M205.7 194.3a8 8 0 0 1-11.4 11.4L128 139.3l-66.3 66.4a8 8 0 0 1-11.4-11.4l66.4-66.3-66.4-66.3a8 8 0 0 1 11.4-11.4l66.3 66.4 66.3-66.4a8 8 0 0 1 11.4 11.4L139.3 128Z"/></svg>',
        teclado: '<svg viewBox="0 0 256 256" width="30" height="30"><path fill="currentColor" d="M224 48H32a16 16 0 0 0-16 16v128a16 16 0 0 0 16 16h192a16 16 0 0 0 16-16V64a16 16 0 0 0-16-16Zm0 144H32V64h192Zm-16-64a8 8 0 0 1-8 8H56a8 8 0 0 1 0-16h144a8 8 0 0 1 8 8Zm0-32a8 8 0 0 1-8 8H56a8 8 0 0 1 0-16h144a8 8 0 0 1 8 8ZM72 160a8 8 0 0 1-8 8h-8a8 8 0 0 1 0-16h8a8 8 0 0 1 8 8Zm96 0a8 8 0 0 1-8 8H96a8 8 0 0 1 0-16h64a8 8 0 0 1 8 8Zm40 0a8 8 0 0 1-8 8h-8a8 8 0 0 1 0-16h8a8 8 0 0 1 8 8Z"/></svg>',
        camera: '<svg viewBox="0 0 256 256" width="30" height="30"><path fill="currentColor" d="M208 56h-27.7l-13.6-20.4A8 8 0 0 0 160 32H96a8 8 0 0 0-6.7 3.6L75.7 56H48a24 24 0 0 0-24 24v112a24 24 0 0 0 24 24h160a24 24 0 0 0 24-24V80a24 24 0 0 0-24-24Zm8 136a8 8 0 0 1-8 8H48a8 8 0 0 1-8-8V80a8 8 0 0 1 8-8h32a8 8 0 0 0 6.7-3.6L100.3 48h55.4l13.6 20.4A8 8 0 0 0 176 72h32a8 8 0 0 1 8 8Zm-88-112a44 44 0 1 0 44 44 44.1 44.1 0 0 0-44-44Zm0 72a28 28 0 1 1 28-28 28 28 0 0 1-28 28Z"/></svg>',
        zap: '<svg viewBox="0 0 256 256" width="22" height="22"><path fill="currentColor" d="M187.6 154.3 155.6 138.3a8 8 0 0 0-8 .5l-14.7 9.8a40.5 40.5 0 0 1-24-24l9.8-14.7a8 8 0 0 0 .5-8l-16-32A8 8 0 0 0 96 64a40 40 0 0 0-40 40 96.1 96.1 0 0 0 96 96 40 40 0 0 0 40-40 8 8 0 0 0-4.4-5.7ZM128 24A104 104 0 0 0 36.8 178l-11.4 34a16 16 0 0 0 20.2 20.2l34-11.4A104 104 0 1 0 128 24Z"/></svg>',
        ok: '<svg viewBox="0 0 256 256" width="16" height="16"><path fill="currentColor" d="M229.7 77.7l-128 128a8 8 0 0 1-11.4 0l-56-56a8 8 0 0 1 11.4-11.4L96 188.7 218.3 66.3a8 8 0 0 1 11.4 11.4Z"/></svg>',
        alerta: '<svg viewBox="0 0 256 256" width="56" height="56"><path fill="currentColor" d="M236.8 188.1 149.4 36.2a24.8 24.8 0 0 0-42.8 0L19.2 188.1a23.5 23.5 0 0 0 0 23.7A24.4 24.4 0 0 0 40.6 224h174.8a24.4 24.4 0 0 0 21.4-12.2 23.5 23.5 0 0 0 0-23.7ZM120 104a8 8 0 0 1 16 0v40a8 8 0 0 1-16 0Zm8 88a12 12 0 1 1 12-12 12 12 0 0 1-12 12Z"/></svg>',
        lixo: '<svg viewBox="0 0 256 256" width="16" height="16"><path fill="currentColor" d="M216 48h-40v-8a24 24 0 0 0-24-24h-48a24 24 0 0 0-24 24v8H40a8 8 0 0 0 0 16h8v144a16 16 0 0 0 16 16h128a16 16 0 0 0 16-16V64h8a8 8 0 0 0 0-16ZM96 40a8 8 0 0 1 8-8h48a8 8 0 0 1 8 8v8H96Zm96 168H64V64h128Z"/></svg>',
        escudo: '<svg viewBox="0 0 256 256" width="16" height="16"><path fill="currentColor" d="M208 40H48a16 16 0 0 0-16 16v58.8c0 89.8 75.8 119.5 91 124.5a15.4 15.4 0 0 0 10 0c15.2-5 91-34.7 91-124.5V56a16 16 0 0 0-16-16Zm-34.3 69.7-56 56a8 8 0 0 1-11.4 0l-24-24a8 8 0 0 1 11.4-11.4l18.3 18.4 50.3-50.4a8 8 0 0 1 11.4 11.4Z"/></svg>',
        caminhao: '<svg viewBox="0 0 256 256" width="16" height="16"><path fill="currentColor" d="m255.4 117-14-35A15.9 15.9 0 0 0 226.6 72H192V64a8 8 0 0 0-8-8H32a16 16 0 0 0-16 16v112a16 16 0 0 0 16 16h17a32 32 0 0 0 62 0h50a32 32 0 0 0 62 0h17a16 16 0 0 0 16-16v-64a7.9 7.9 0 0 0-.6-3ZM80 208a16 16 0 1 1 16-16 16 16 0 0 1-16 16Zm112 0a16 16 0 1 1 16-16 16 16 0 0 1-16 16Z"/></svg>',
        cartao: '<svg viewBox="0 0 256 256" width="16" height="16"><path fill="currentColor" d="M224 48H32a16 16 0 0 0-16 16v128a16 16 0 0 0 16 16h192a16 16 0 0 0 16-16V64a16 16 0 0 0-16-16Zm0 16v24H32V64Zm0 128H32v-88h192Zm-16-24a8 8 0 0 1-8 8h-32a8 8 0 0 1 0-16h32a8 8 0 0 1 8 8Z"/></svg>'
    };
    var ICONE_SELO = { 'ph-shield-check': IC.escudo, 'ph-truck': IC.caminhao, 'ph-credit-card': IC.cartao };

    /* ---------- janela (shadow DOM: o CSS da loja não interfere) ---------- */
    var host, sh, ui = {};
    function css() {
        var p = V('cor_primaria', '#303030'), fundo = V('cor_fundo', '#ffffff'), borda = V('cor_borda', '#e2e8f0'), fonte = V('fonte', 'Onest');
        return ':host{all:initial}*{box-sizing:border-box}' +
            '.ov{position:fixed;inset:0;z-index:2147483600;background:rgba(15,23,42,.45);opacity:0;pointer-events:none;transition:opacity .25s}' +
            '.ov.on{opacity:1;pointer-events:auto}' +
            '.pn{position:absolute;top:0;right:0;height:100%;width:min(480px,100%);background:' + fundo + ';display:flex;flex-direction:column;transform:translateX(100%);transition:transform .32s cubic-bezier(.2,.8,.2,1);box-shadow:-10px 0 40px rgba(15,23,42,.18);' +
            'font-family:"' + fonte + '",system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a;font-size:14px;line-height:1.45}' +
            '.ov.on .pn{transform:none}' +
            '.hd{padding:22px 22px 14px;border-bottom:1px solid ' + borda + ';position:relative}' +
            '.hd h2{margin:0 36px 4px 0;font-size:22px;font-weight:800;line-height:1.2;letter-spacing:-.01em}' +
            '.hd p{margin:0;color:#64748b;font-size:14px}' +
            '.x{position:absolute;top:18px;right:16px;border:0;background:none;color:#64748b;cursor:pointer;padding:6px;border-radius:8px;display:flex}' +
            '.x:hover{background:#f1f5f9}' +
            '.bd{flex:1;overflow-y:auto;padding:16px 22px 22px}' +
            '.ft{border-top:1px solid ' + borda + ';padding:12px 16px;display:flex;flex-wrap:wrap;gap:8px 16px;justify-content:center;color:#475569;font-size:12px}' +
            '.ft span{display:inline-flex;align-items:center;gap:5px}' +
            '.back{display:inline-flex;align-items:center;gap:6px;border:0;background:none;color:#64748b;font:600 13px inherit;font-family:inherit;cursor:pointer;padding:4px 0;margin:0 0 12px}' +
            '.back:hover{color:' + p + '}' +
            '.ops{display:grid;gap:10px}' +
            '.op{position:relative;display:flex;gap:12px;align-items:flex-start;text-align:left;width:100%;border:1.5px solid ' + borda + ';background:#fff;border-radius:14px;padding:14px;cursor:pointer;font:inherit;color:inherit;transition:border-color .15s,box-shadow .15s,transform .1s}' +
            '.op:hover{border-color:' + p + ';box-shadow:0 4px 14px rgba(15,23,42,.08)}.op:active{transform:scale(.99)}' +
            '.op.on{border-color:' + p + ';box-shadow:0 0 0 1px ' + p + ' inset}' +
            '.op img{width:64px;height:64px;object-fit:cover;flex:none;border-radius:10px;background:#f1f5f9}.op img.c{border-radius:50%}' +
            '.op .tx{flex:1;min-width:0}.op .nm{font-weight:700;font-size:16px;line-height:1.3}' +
            '.op .ds{color:#475569;font-size:13px;margin-top:3px}.op .ds p{margin:0 0 2px}' +
            '.op .pz{display:inline-flex;align-items:center;gap:4px;margin-top:6px;color:#64748b;font-size:12px;font-weight:600}' +
            '.op .pr{flex:none;font-weight:800;font-size:15px;color:' + p + ';white-space:nowrap;padding-left:6px}' +
            '.selo{position:absolute;top:-9px;right:14px;background:' + p + ';color:#fff;font-size:10.5px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:3px 9px;border-radius:999px}' +
            '.dc{display:flex;gap:14px;align-items:center;border:1.5px solid ' + borda + ';border-radius:14px;padding:16px;margin-bottom:10px;cursor:pointer;background:#fff;width:100%;text-align:left;font:inherit;color:inherit}' +
            '.dc:hover{border-color:' + p + '}.dc svg{color:' + p + ';flex:none}.dc h4{margin:0 0 2px;font-size:15px}.dc p{margin:0;color:#64748b;font-size:13px}' +
            '.dc.zp svg{color:#25d366}' +
            '.obg{display:inline-flex;align-items:center;gap:4px;margin-top:6px;background:#fef2f2;color:#dc2626;font-size:10.5px;font-weight:800;padding:3px 8px;border-radius:6px;border:1px solid #fecaca;text-transform:uppercase}' +
            '.pula{display:block;margin:14px auto 0;border:0;background:none;color:#64748b;font:600 13px inherit;font-family:inherit;text-decoration:underline;cursor:pointer}' +
            '.tb{border:1px solid ' + borda + ';border-radius:12px;padding:10px;display:grid;gap:8px;margin-bottom:14px}' +
            '.tr{display:grid;grid-template-columns:44px repeat(var(--n),minmax(0,1fr));gap:6px;align-items:center}' +
            '.th{font-size:11px;font-weight:800;color:#64748b;text-transform:uppercase;text-align:center}' +
            '.eye{font-weight:800;font-size:13px;line-height:1.1}.eye small{display:block;color:#94a3b8;font-size:10px;font-weight:600}' +
            'select{width:100%;height:38px;border:1px solid ' + borda + ';border-radius:8px;background:#f8fafc;font:inherit;font-size:13px;padding:0 4px;color:#0f172a}' +
            '.fld{display:grid;gap:5px;margin-bottom:12px}.fld label{font-size:13px;font-weight:700}' +
            '.fld input{height:42px;border:1px solid ' + borda + ';border-radius:8px;background:#f8fafc;font:inherit;padding:0 12px;color:#0f172a}' +
            '.btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:48px;border:0;border-radius:12px;background:' + p + ';color:#fff;font:800 14px inherit;font-family:inherit;letter-spacing:.02em;cursor:pointer;text-decoration:none;padding:0 16px}' +
            '.btn:hover{filter:brightness(1.1)}.btn[disabled]{opacity:.6;cursor:default}' +
            '.btn.sec{background:#f1f5f9;color:#0f172a}.btn.zp{background:#25d366}' +
            '.up{display:grid;place-items:center;gap:4px;text-align:center;border:2px dashed ' + borda + ';border-radius:14px;padding:22px;cursor:pointer;margin-bottom:12px;background:#f8fafc}' +
            '.up:hover{border-color:' + p + '}.up svg{color:' + p + '}.up span{color:#64748b;font-size:12.5px}' +
            '.fi{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-radius:10px;background:#ecfdf5;color:#065f46;font-weight:600;font-size:13px;margin-bottom:8px}' +
            '.fi button{border:0;background:none;color:#b91c1c;cursor:pointer;display:flex}' +
            '.dnp{background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:12px 14px;margin-bottom:14px;color:#b45309;font-size:13px}.dnp b{display:block;color:#92400e;font-size:14px;margin-bottom:4px}.dnp p{margin:0 0 3px}' +
            '.dnp .mdb{margin:10px 0 8px}.dnp .mdo{font-size:12px;opacity:.85}.dnp.ok{background:#f0fdf4;border-color:#bbf7d0;color:#166534}.dnp.ok b{color:#166534;display:flex;align-items:center;gap:6px}' +
            '.dnp .mdl{background:none;border:0;padding:4px 0 0;color:#166534;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer}' +
            '.err{color:#dc2626;font-size:13px;font-weight:700;text-align:center;margin:6px 0 10px}' +
            '.okb{background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:12px 14px;color:#047857;font-weight:700;margin-bottom:16px;display:flex;gap:8px}' +
            '.ln{border:1.5px solid ' + borda + ';border-radius:14px;padding:14px;margin-bottom:12px}' +
            '.ln .hh{display:flex;gap:12px;align-items:center}.ln img,.ln .ph{width:60px;height:60px;border-radius:10px;object-fit:cover;background:#e2e8f0;flex:none}' +
            '.ln h4{margin:0;font-size:15px;line-height:1.3}.ln .vl{font-weight:800;font-size:16px;color:' + p + ';margin-top:2px}' +
            '.ln .ds{color:#475569;font-size:13px;margin-top:8px}.ln .pz{color:#64748b;font-size:12.5px;font-weight:700;margin-top:8px}.ln .btn{margin-top:12px}' +
            '.ctr{text-align:center;padding:22px 6px}.ctr svg{color:#f59e0b;margin-bottom:8px}.ctr h3{margin:0 0 8px;font-size:19px}.ctr .sb{color:#64748b;margin-bottom:22px}.ctr .sb p{margin:0 0 4px}.ctr .btn{margin-bottom:10px}' +
            '.spin{width:44px;height:44px;border-radius:50%;border:4px solid #e2e8f0;border-top-color:' + p + ';animation:g 1s linear infinite;margin:40px auto 14px}@keyframes g{to{transform:rotate(360deg)}}' +
            '.zfl{position:absolute;right:16px;bottom:64px;width:46px;height:46px;border-radius:50%;background:#25d366;color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 16px rgba(0,0,0,.2);text-decoration:none}' +
            '@media(max-width:520px){.hd{padding:18px 18px 12px}.hd h2{font-size:20px}.bd{padding:14px 16px 18px}.op .nm{font-size:15px}}' +
            '.topo,.passos,.pw,.ctx{display:none}' + (MODAL() ? cssModal() : '') + (DIV() ? cssDiv() : '');
    }
    /* Formato "modal" (19/10/2026): o mesmo visual do Provador Virtual da loja (modal central, "Provador virtual" + logo,
       barra de progresso, Powered by). Só muda a apresentação; perguntas, rotas e lentes são as mesmas. */
    function MODAL() { return V('layout', 'gaveta') === 'modal'; }
    function DIV() { return V('layout', 'gaveta') === 'dividido'; }
    /* Layout "dividido" (11/12/2026, Maxilook): tela cheia, armação à esquerda e as perguntas à direita. */
    function cssDiv() {
        var tinta = V('cor_tinta', '#1a1a1a'), p = V('cor_primaria', '#e0186c'), fundo = V('cor_superficie', '#f4f2f3'), linha = V('cor_linha', '#e4dfe1'), t2 = V('cor_texto2', '#6b6266');
        return '.pn{inset:0;width:100%;max-width:none;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:auto auto auto minmax(0,1fr) auto auto;background:' + fundo + ';color:' + tinta + ';transform:translateY(16px);box-shadow:none}' +
            '.ov{background:#fff}.esq{grid-column:1;grid-row:1/-1;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:76px 40px 40px;position:relative;min-width:0}' +
            '.esq .lg{position:absolute;top:22px;left:28px;height:34px;width:auto}.esq .ft2{width:min(100%,560px);max-height:62vh;object-fit:contain}.esq b{font-size:14px;font-weight:500;color:' + t2 + ';text-align:center}' +
            '.passos{grid-column:2;grid-row:1;display:flex;gap:0;margin:24px 72px 22px;border-radius:99px;overflow:hidden;background:' + linha + '}.passos i{flex:1;height:4px;background:' + linha + ';transition:background .3s}.passos i.on{background:' + tinta + '}' +
            '.faixa{grid-column:2;grid-row:2;background:' + tinta + ';color:#fff;text-align:center;font-size:13px;font-weight:600;padding:8px 16px}.faixa:empty{display:none}' +
            '.hd{grid-column:2;grid-row:3;border:0;padding:22px 36px 4px;position:static}.hd h2{margin:0;font-size:22px;font-weight:700;letter-spacing:-.01em}.hd p{color:' + t2 + ';margin-top:4px}' +
            '.bd{grid-column:2;grid-row:4;padding:16px 36px 28px;min-height:0}.total{grid-column:2;grid-row:5}.ft,.pw{grid-column:2}.ft{grid-row:6;border:0;justify-content:flex-start;padding:6px 36px 8px;color:' + t2 + '}.pw{display:none}' +
            '.x{position:absolute;top:9px;right:22px;color:' + tinta + ';padding:8px;z-index:3}.x:hover{background:' + linha + '}' +
            '.back{position:absolute;top:11px;left:calc(50% + 24px);margin:0!important;font-size:0;color:' + tinta + ';padding:8px;border-radius:8px;z-index:3}.back svg{width:20px;height:20px}.back:hover{background:' + linha + '}' +
            '.ops{gap:14px}.op,.dc,.ln,.tb,.up,.ilu,.rs,.avz,.sb2{border-radius:16px}.op{border:1.5px solid ' + linha + ';padding:16px 18px;align-items:center;flex-wrap:wrap}.op.dest{border-color:' + p + '}' +
            '.op:hover{border-color:' + tinta + ';box-shadow:0 4px 16px rgba(40,10,20,.07)}.op.on{border-color:' + tinta + ';box-shadow:0 0 0 1px ' + tinta + ' inset}' +
            '.op .nm{font-size:15.5px;font-weight:700;display:block}.op .ds{display:block;color:' + t2 + ';font-size:13.5px}.op .ic{flex:none;width:52px;display:flex;justify-content:center;color:' + tinta + '}.op img{width:68px;height:68px;object-fit:contain;background:none}' +
            '.op .pr{align-self:flex-start;text-align:right;font-size:15px;color:' + tinta + ';font-weight:700}.op .pr small{display:block;font-size:11.5px;font-weight:500;color:' + t2 + '}' +
            '.it{display:grid;gap:4px;margin-top:7px;font-size:13.5px}.it span{display:flex;gap:7px;align-items:flex-start}.it svg{flex:none;margin-top:2px;color:' + p + '}' +
            '.op .seta{flex:none;color:' + t2 + ';font-size:20px;line-height:1}.selo{background:' + p + ';text-transform:none;letter-spacing:0;font-size:11.5px;font-weight:700;padding:4px 12px;top:-12px}' +
            '.fx{flex-basis:calc(100% + 36px);margin:2px -18px -16px;background:' + p + ';color:#fff;border-radius:0 0 13px 13px;text-align:center;font-size:13px;font-weight:700;padding:8px}' +
            '.rd{flex:none;width:20px;height:20px;border-radius:50%;border:2px solid #b9b0b4;align-self:flex-start;margin-top:1px}.op.on .rd{border-color:' + tinta + ';background:radial-gradient(' + tinta + ' 0 5px,transparent 5.6px)}' +
            '.grd{grid-template-columns:repeat(4,1fr);gap:10px}.grd .op{justify-content:center;padding:16px 6px}.grd .tx{flex:none}.grd .seta{display:none}' +
            '.total{display:none;background:' + fundo + ';box-shadow:0 -6px 18px rgba(40,10,20,.06);padding:12px 36px 16px}.total.on{display:block}.total .tl{align-items:flex-start}.total .tv{display:grid;justify-items:end;gap:2px;text-align:right}.total .tv small{font-size:12px;font-weight:500;color:' + t2 + '}.op .pr .ca{display:block;font-style:normal;font-size:11.5px;font-weight:500;color:' + t2 + ';margin-top:3px}.pa{font-style:normal;font-weight:700;font-size:17px;color:' + tinta + '}.pa:empty{display:none}.pa s{font-weight:400;font-size:13px;color:' + t2 + ';margin-left:8px}.ctx .pa{font-size:13px}.ctx .pa s{font-size:11.5px;margin-left:6px}.total .btn.pulsa{animation:pulsa .45s ease}@keyframes pulsa{50%{transform:scale(1.035)}}.total div{display:flex;justify-content:space-between;font-size:14px;margin-bottom:8px}.total b{font-size:16px}' +
            '.btn{background:' + p + ';border-radius:12px;min-height:52px;font-size:15px;font-weight:700;letter-spacing:0}.btn.sec{background:#fff;color:' + tinta + ';border:1.5px solid ' + linha + '}.btn.zp{background:#128c4b}' +
            '.dc{border:1.5px solid ' + linha + ';padding:18px;margin-bottom:12px}.dc:hover{border-color:' + tinta + '}.dc svg{color:' + tinta + ';width:24px;height:24px}.dc h4{font-size:15.5px}.dc p{font-size:13.5px;color:' + t2 + '}.dc.zp svg{color:#128c4b}' +
            '.avz{display:flex;gap:12px;align-items:center;background:#fff;border:1.5px solid ' + linha + ';padding:13px 16px;margin-top:14px;text-decoration:none;color:inherit;font-size:13.5px}.avz svg{color:#128c4b;flex:none}.avz b{display:block;font-size:14px}.avz span{flex:1;color:' + t2 + '}.avz b{color:' + tinta + '}' +
            '.sb2{background:#fff;border:1.5px solid ' + linha + ';margin-bottom:22px;font-size:13.5px}.sb2 summary{cursor:pointer;padding:12px 16px;font-weight:700;list-style:none;display:flex;justify-content:space-between}.sb2 summary::-webkit-details-marker{display:none}.sb2 summary:after{content:"+";font-size:18px;line-height:1}.sb2[open] summary:after{content:"–"}' +
            '.sb2 table{width:100%;border-collapse:collapse}.sb2 td,.sb2 th{text-align:left;padding:8px 16px;border-top:1px solid ' + linha + ';font-weight:500}.sb2 th{font-size:12px;color:' + t2 + '}' +
            '.ilu{background:#fff;border:1.5px solid ' + linha + ';padding:14px 16px;margin-bottom:24px}.ilu .tg{display:inline-flex;background:' + fundo + ';border-radius:99px;padding:3px;margin-bottom:6px}.ilu .tg button{border:0;background:none;font:600 12.5px inherit;font-family:inherit;padding:6px 13px;border-radius:99px;cursor:pointer;color:' + t2 + '}.ilu .tg button.on{background:' + tinta + ';color:#fff}' +
            '.ilu svg.cena{width:100%;height:auto;display:block}.ilu .raio{stroke-dasharray:10 12;animation:raio 1.1s linear infinite}@keyframes raio{to{stroke-dashoffset:-22}}.ilu .azd{transition:opacity .35s}.ilu.com .azd{opacity:.1}.ilu .leg{font-size:12.5px;color:' + t2 + '}@media(prefers-reduced-motion:reduce){.ilu .raio{animation:none}}' +
            '.rs{background:#fff;border:1.5px solid ' + linha + ';padding:18px;margin-bottom:14px}.rs .l{display:flex;gap:14px;align-items:center;padding-bottom:14px}.rs .l+.l{border-top:1px solid ' + linha + ';padding-top:14px}.rs img{width:64px;height:64px;object-fit:contain;flex:none}.rs .m{flex:1;min-width:0;font-weight:700;font-size:14.5px;line-height:1.35}.rs .m small{display:block;font-weight:500;color:' + t2 + ';font-size:13px;margin-top:2px}.rs .v{font-weight:700;white-space:nowrap}' +
            '.rs .tt{display:flex;justify-content:space-between;border-top:1px solid ' + linha + ';padding-top:14px;font-size:17px;font-weight:700}.muda{background:#fff7e0;border:1.5px solid #efd58a;border-radius:16px;padding:13px 16px;margin-bottom:14px;font-size:13.5px;line-height:1.45}.muda b{display:block;margin-bottom:2px}' +
            'select,.fld input{background:#fff;border-color:#cfc6ca;height:46px;border-radius:10px}.tb{background:#fff}.zfl{display:none}' +
            '.op:focus-visible,.dc:focus-visible,.btn:focus-visible,.x:focus-visible,.back:focus-visible,.avz:focus-visible,.tg button:focus-visible,summary:focus-visible{outline:3px solid ' + p + ';outline-offset:2px}' +
            '@media(max-width:860px){.pn{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto auto auto minmax(0,1fr) auto auto}.esq{display:none}.ctx{display:flex;grid-column:1;grid-row:3;margin:12px 18px 0;padding:6px 14px 6px 6px;background:#fff;border:1px solid ' + linha + ';border-radius:14px;gap:10px;align-items:center}.ctx img{width:40px;height:40px}.op .pr .ca span{display:block}.ctx small{display:none}.ctx span{flex:1;min-width:0;grid-template-columns:minmax(0,1fr)}.ctx .pa{display:block}.ctx b{display:block;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.hd{grid-row:4}.bd{grid-row:5}.total{grid-row:6}.ft{grid-row:7}.passos,.faixa,.hd,.bd,.total,.ft{grid-column:1}.passos{margin:24px 54px 20px}.back{left:8px}.x{right:8px}.hd{padding:16px 18px 2px}.hd h2{font-size:20px}.bd{padding:14px 18px 22px}.total{padding:12px 18px 14px}.ft{padding:4px 18px 8px;font-size:11.5px;gap:4px 12px}' +
                '.op{padding:14px;gap:10px}.op .ic{width:40px}.op img{width:50px;height:50px}.fx{margin:2px -14px -14px;flex-basis:calc(100% + 28px)}.op .pr{font-size:14px;padding-left:0}.grd{grid-template-columns:repeat(3,1fr)}.sb2 td,.sb2 th{padding:8px 10px}}';
    }
    var CK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5.5 5.5L20 7"/></svg>';
    var svg = function (d) { return '<svg width="44" height="34" viewBox="0 0 44 34" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
    var LENTE = 'M6 8c8-4 24-4 32 0 1 12-4 20-16 20S5 20 6 8z';
    var ICD = { grau: svg('<path d="' + LENTE + '"/><path d="M22 12v10M17 17h10"/>'), semgrau: svg('<path d="' + LENTE + '"/><path d="M15 21l8-9M21 22l6-7"/>'),
        leitura: svg('<path d="M22 8c-4-3-10-3-16-2v20c6-1 12-1 16 2 4-3 10-3 16-2V6c-6-1-12-1-16 2zM22 8v20"/>'), armacao: svg('<rect x="3" y="11" width="15" height="13" rx="6"/><rect x="26" y="11" width="15" height="13" rx="6"/><path d="M18 16c2-2 6-2 8 0"/>') };
    function ilustra() {   // luz das telas: desenho próprio
        var az = '', ab = '', y, k; for (k = 0; k < 5; k++) { y = 34 + k * 13; ab += '<path class="raio" d="M72 ' + y + 'H352" stroke="#3f6fe0" stroke-width="3"/>'; az += '<path class="raio" d="M372 ' + y + 'L520 ' + (48 + k * 6) + '" stroke="#3f6fe0" stroke-width="3"/>'; }
        return '<div class="ilu"><div class="tg" role="group" aria-label="Comparar"><button type="button" data-a="ilu" data-v="sem" class="on">Sem filtro</button><button type="button" data-a="ilu" data-v="com">Com filtro de luz azul</button></div>' +
            '<svg class="cena" viewBox="0 0 590 120" fill="none" aria-hidden="true"><rect x="26" y="26" width="36" height="66" rx="7" stroke="currentColor" stroke-width="3" fill="#e8eefc"/>' + ab + '<g class="azd">' + az + '</g><ellipse cx="362" cy="60" rx="10" ry="42" fill="#fff" stroke="currentColor" stroke-width="2.5"/>' +
            '<path d="M524 60c12-16 38-16 50 0-12 16-38 16-50 0z" fill="#fff" stroke="currentColor" stroke-width="2.5"/><circle cx="549" cy="60" r="7" fill="currentColor"/></svg><div class="leg">A luz azul das telas passa direto pela lente comum.</div></div>';
    }
    function cartao(e, o) {
        var on = st.sel[e.id] && st.sel[e.id].op === String(o.id), it = Array.isArray(o.itens) ? o.itens : [];
        return '<button type="button" class="op' + (on ? ' on' : '') + (o.selo && !e.marcar ? ' dest' : '') + '" data-a="' + (e.marcar ? 'marca' : 'op') + '" data-op="' + esc(o.id) + '"' + (e.marcar ? ' aria-pressed="' + !!on + '"' : '') + '>' + (o.selo ? '<span class="selo">' + esc(o.selo) + '</span>' : '') +
            (e.marcar ? '<span class="rd"></span>' : '') + (o.icone && ICD[o.icone] ? '<span class="ic">' + ICD[o.icone] + '</span>' : '') + (o.img ? '<img src="' + esc(o.img) + '" alt="">' : '') +
            '<span class="tx"><span class="nm">' + esc(o.nome) + '</span>' + (o.desc ? '<span class="ds">' + rico(o.desc) + '</span>' : '') + (it.length ? '<span class="it">' + it.map(function (x) { return '<span>' + CK + esc(x) + '</span>'; }).join('') + '</span>' : '') + (o.prazo ? '<span class="pz">' + IC.relogio + esc(o.prazo) + '</span>' : '') + '</span>' +
            (o.preco ? '<span class="pr">' + (o.preco_rotulo ? '<small>' + esc(o.preco_rotulo) + '</small>' : '') + esc(o.preco) + (e.marcar && precoArmacao() && precoBr(o.preco) ? '<em class="ca"><span>com armação</span> ' + brl(precoArmacao() + precoBr(o.preco)) + '</em>' : '') + '</span>' : (e.marcar ? '' : '<span class="seta" aria-hidden="true">›</span>')) + (o.faixa ? '<span class="fx">' + esc(o.faixa) + '</span>' : '') + '</button>';
    }
    function telaCartoes(e) {
        var ops = (e.opcoes || []).filter(function (o) { return o && o.ativo !== false; }), h = '';
        if (e.marcar && !st.sel[e.id]) { var pd = ops.filter(function (o) { return o.padrao; })[0] || ops[0]; if (pd) st.marcada = String(pd.id); } else if (e.marcar) st.marcada = st.sel[e.id].op;
        if (e.saiba) h += '<details class="sb2"><summary>' + esc(e.saiba.titulo) + '</summary><table><tr>' + e.saiba.colunas.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr>' + e.saiba.linhas.map(function (l) { return '<tr>' + l.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></details>';
        if (e.ilustra === 'luz_azul') h += ilustra();
        h += '<div class="ops' + (e.formato === 'grade' ? ' grd' : '') + '">' + ops.map(function (o) { return cartao(e, o); }).join('') + '</div>';
        if (e.ajuda && ZAP) h += '<a class="avz" data-a="zaplink" target="_blank" rel="noopener" href="' + linkZap('Olá! Estou em dúvida sobre qual lente escolher. Armação: ' + produtoNome()) + '">' + IC.zap + '<span><b>' + esc(e.ajuda) + '</b>Fale com a gente no WhatsApp</span></a>';
        return h;
    }
    function pintaTotal(e) {   // etapa de marcar: opção escolhida + preço + Continuar
        if (!ui.t) return; var o = e && e.marcar && (e.opcoes || []).filter(function (x) { return String(x.id) === st.marcada; })[0];
        ui.t.classList.toggle('on', !!o); if (!o) { ui.t.innerHTML = ''; return; }
        var pa = precoArmacao(), pl = precoBr(o.preco);
        ui.t.innerHTML = (pa && pl ? '<div class="tl"><span>Total</span><span class="tv"><b>' + brl(pa + pl) + '</b><small>Armação ' + brl(pa) + ' + lente ' + brl(pl) + '</small></span></div>' : '<div><span>Sua lente</span><b>' + esc(o.preco || '') + '</b></div>') + '<button type="button" class="btn" data-a="continua">Continuar</button>';
        [].forEach.call(ui.b.querySelectorAll('.op'), function (b) { var s = b.getAttribute('data-op') === st.marcada; b.classList.toggle('on', s); b.setAttribute('aria-pressed', s); });
    }
    function precoBr(t) { var m = String(t || '').replace(/\s/g, '').match(/(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/); return m ? Number(m[1].replace(/\./g, '') + '.' + (m[2] || '0')) : 0; }
    function precoPagina() {   // 14/12/2026: preço da variante escolhida (com promoção), como a loja mostra na página
        var r = { preco: 0, de: 0 };
        try {
            var p = document.getElementById('price_display') || document.querySelector('.js-product-form .js-price-display,.js-price-display');
            if (p) r.preco = precoBr(p.textContent) || (Number(p.getAttribute('data-product-price')) / 100) || 0;
            var c = document.getElementById('compare_price_display') || document.querySelector('.js-compare-price-display');
            if (c && getComputedStyle(c).display !== 'none' && String(c.textContent).trim()) r.de = precoBr(c.textContent);
            if (!(r.de > r.preco)) r.de = 0;
        } catch (e) {}
        return r;
    }
    function pintaArmacao() {
        if (!DIV() || !sh) return;
        var a = precoArmacao(), d = precoPagina().de, h = a ? brl(a) + (d ? ' <s>' + brl(d) + '</s>' : '') : '';
        [].forEach.call(sh.querySelectorAll('.pa'), function (x) { x.innerHTML = h; });
    }
    function precoArmacao() {
        if (Number(window.PLL_PRECO_ARMACAO) > 0) return Number(window.PLL_PRECO_ARMACAO);
        var pp = precoPagina().preco; if (pp > 0) return pp;
        try { var ps = LS.variants.map(function (v) { return Number(v.price_number); }); if (ps[0] > 0 && ps.every(function (x) { return x === ps[0]; })) return ps[0]; } catch (e) {}
        return 0;
    }
    /* Escolha da lente no layout dividido: 1) tudo que o cliente marcou; 2) outra espessura com o mesmo tratamento, se o grau não couber;
       3) "sem tratamento" que não existe no grau vira antirreflexo. Sempre UMA lente, a mais barata que serve, com aviso quando muda. */
    function escolheLente() {
        var base = escolhas().map(function (s) { return s.tag; }).join(',').split(',').filter(Boolean), d = st.rx.dados || {}, oo = olhos(d), add = num(d.od_add) != null ? num(d.od_add) : num(d.oe_add);
        var todas = (L.lentes || []).filter(function (l) { return l.ativo !== false; });
        var cabe = function (l) { return oo.every(function (o) { return o.esf >= num(l.esf_min) - 1e-6 && o.esf <= num(l.esf_max) + 1e-6 && o.cil >= num(l.cil_min) - 1e-6; }) && !(add > 0 && num(l.add_max) != null && add > num(l.add_max) + 1e-6); };
        var acha = function (tags, livre) { return todas.filter(function (l) { return tags.every(function (t) { return l.tags.indexOf(t) !== -1; }) && (livre || cabe(l)); }).sort(function (a, b) { return a.preco - b.preco; })[0]; };
        var pedida = acha(base, true), l = acha(base);
        if (!l) l = acha(base.filter(function (t) { return !/^mat:/.test(t); }));
        if (!l && base.indexOf('nenhum') !== -1) l = acha(base.filter(function (t) { return !/^mat:/.test(t) && t !== 'nenhum'; }).concat('ar'));
        return { lente: l, pedida: pedida, mudou: !!(l && pedida && l !== pedida) };
    }
    function resumo() {
        var r = escolheLente(), l = r.lente, a = precoArmacao();
        track('recomendou', { lente: l ? l.nome : null, preco: l ? Number(l.preco) : 0, lentes: l ? [l.nome] : [], escolhas: escolhas().map(function (s) { return s.nome; }), receita_modo: st.rx.metodo, grau: st.rx.dados || null, mudou: r.mudou });
        if (!l) return semLente();
        st.lentes = [l]; cab(T('resumo_titulo', 'Confira seu pedido'), '');
        var rx = { manual: 'Receita digitada', upload: 'Receita anexada', whatsapp: 'Receita: enviar pelo WhatsApp', leitura: 'Grau de leitura ' + (st.rx.leitura || '') }[st.rx.metodo] || 'Sem grau';
        ui.b.innerHTML = voltarHtml('voltar') + (r.mudou ? '<div class="muda"><b>Ajustamos a lente para o seu grau</b>A opção que você marcou (' + brl(r.pedida.preco) + ') não atende esse grau. A indicada é a de baixo, por ' + brl(l.preco) + '.</div>' : '') +
            '<div class="rs"><div class="l">' + (fotoArmacao() ? '<img src="' + esc(fotoArmacao()) + '" alt="">' : '') + '<span class="m">' + esc(produtoNome()) + '<small>Armação</small></span>' + (a ? '<span class="v">' + brl(a) + '</span>' : '') + '</div>' +
            '<div class="l">' + (l.img ? '<img src="' + esc(l.img) + '" alt="">' : '') + '<span class="m">' + esc(l.nome) + '<small>' + esc(rx) + '</small></span><span class="v">' + brl(l.preco) + '</span></div>' + (a ? '<div class="tt"><span>Total</span><span>' + brl(a + Number(l.preco)) + '</span></div>' : '') + '</div>' +
            (st.rx.metodo === 'whatsapp' ? '<div class="muda">' + rico(T('resumo_depois', 'Depois da compra, nossa equipe te chama no WhatsApp para pedir a receita e as medidas. Se o seu grau precisar de outra lente, avisamos antes de produzir.')) + '</div>' : '') +
            '<button type="button" class="btn" data-a="compra" data-i="0">' + esc(T('botao_carrinho', 'Adicionar ao carrinho')) + '</button>';
        ui.b.scrollTop = 0; avisaPrevia('resultado');
    }
    var FONTE_LOJA = '';
    var LOGO_PL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAOUAAAAoCAMAAAA2Yc1OAAAAYFBMVEUAAAB2Muz18f18DvaRWfFsZ/wAAP8AAAAAAAAAAAB8Oe17Ou3/AP+pVP+0jvTJr/dVVaqHO/t/AH+AO/R/P7+AO/SAO/QAAAB7Oe0AAACDPfp9O/V7Oe17OOwAAAB7OezQS/HyAAAAIHRSTlNg6f8E/gMBry/Sr08BA//+AyMCawTFlQD8+/4Kki6QcnVUoNsAAAaeSURBVHja3ZoJc9sqEIBFEKADOc7RhyyE9P//ZXeX21frmcZvEqbjRIBcPu29SmPSEPZoqiGsMD9jNAlJwoe2gochLKfpn0QpgcZ9DGwuBhtWZwzXTz6RlF9FCWIbf83LspSUcLn8Gn+EOBuvlnyoCTPpwM3xmQeyML6EkhvLrjISJ3NPlKY1+7Ksxv57Sq7vQALmbCX//pTCDHcgUZr2KL875QRfXGMx+ldg7rDpe1NKac9k176+vBzqKWv0/0Ap0BN5nwDxO59AQ1CnmDPZz8laHmfzFi5qG2usGWtRti84Xs+EaZ9OGV2evOX70rz4owiac6tkry8tm+GjskxDz6aBYUy39X2vms4UU41S6K27TdFaXgmjgwu8oaF7ty5NlhsqSkxT9nXdITE5Gu3cmzUyZA32zTkJs3xch2H9wNQF1uxb2sKdc6K2yzOFZS8vDAV6YJcqu51OPX74QSdUaaqhi7x2wpU4cKUzTR/XFSHTpB/4FSWlCGnKMrPRfGoI5yxYzQRiWQZw+yNbaMwrN9yaNSqBJCRneEnpzs0SpMhaFGgxHKUGcBSVIE+nzR9fNQGsP5VrW8GAyMo0xToulZRNTYkukVIx/FyNRAfpz00MyyiBal58pMOQzv9EeSWMgG3WwWQkL+sJ+6YDDc3iQ7heqa6Pa0G04TlEho4gFW6gx3FPlgL9/jKMzo1gT+1OZN45WIl+xIYN1rqdYp19mBJMszLLmnLLBz8FJe2j/qlyTfmDJ71OWu6/SN2h5KBg8IPGSmIklX03ProjTt4AAPjro5QoSXaLMtlaQ4dWaeqUofxak6i6eBllS8p9hxKPPJjJCixxGUCQAPHgOiAAOzsKqzX38f5BWTIfSWqzLCiz3yR5qDjVVGt9EJ7KRleItngMN7wP/JfujWO8tHxHMXLmVRYVdmHCshTeNCdDfYSSUUrQHiBglpwFpan8Zj57eeSwM23vETcrdHhE221KlFyOoXMQFcYzUtidXKYL6XXQ4QcoD16MHpbdp4wkfXnM0t10QbzduTMK4LcpUQf3NOjMxAWn8MzwGFiMjlaSfv8tJSlrm34/QExh55T9LUp1SellGKPEI5RriCEhIOKZJUMZWogpQGTGHD+NNQ9Qevllt8MO2Tz/gvKKLONcj3zdo5RzHa8N4VnUzpEuWMS4pOS3KNl8bovA/BqnrmpsH+wyU9Z22QVV7fzKI3aJRmjLIaJvtVjvci/LUA5OZ3apS1lyO8lM2QbBtW2KJq9RvLd9bJ8pr/hYnxlFcd/3sercLtlFbo5uR4akwWcGAVOQw11zmu8Spa9dAmUqtlpvmGih5HyCqd6Kl1umNJdrwSJ7j189BhXjZZMfWUFJxxSThjFN7r919zkP6CV0NRwGFAw1nKpe8e5CBF1WTdmRTvkgiPVjhKdBlG1W1gNCJci5pZmbuU9XUG55rTtFKeFclOEpi87nSV1WYnW6iJcrtoglF2Zt28F8SlJWB9mcfAdxMUTGkgsKM8wQuDdOaCRPFh8FUYJUF9R9jZTgZ1LUQJ+D4bJloWfAGHKXeSzWE10EzpRkp4rKsPwwwh35uWDR1akA3FeJbZn7eGnQ8FnP0XwSjU8GPnEWvRBleJTjFrfsS9BYzpEX0mCsSSBvhajhR8h9WhYnUJnxHhE1NpcVylSUXVlyqHKuyF7L2qwsUs5yH+q3jVZzt3qxkrktvgh8RzXFqngHBbUjZevCV5Ahv/eUPqTg7VBfstAeCD0C5m0zT+FVUV+qsvCqfEqnqqIsCbhKb/3ou3qiqSsvbhzDwooxLKwGTt01LXBuoOft+45xAyKhZs9Ui4GTGpagsQPMtSN2RLC2ObzCOOCIGfvBixd/xK8O7r5R6EE3L6Bm24ooSEuwlkMKrjflBirTmuoG3N/574my5NQHT0WyjN0SrCwn/zYgbVgGi80CoddwvXsfxelZgCg1byZSfJZGSgqKGbCAz8vI/yUvSWJjAxykWwfGBmx4yLgGnY7YTUwb6GWOX3cfK3RIQKVhX8wJ3ixlBVywu+1YVPvwSujrKfPQvHobd2+Dfvc/j+dtL0N2JpBSXO0WXKm7nkOZG45HK+T7ZItETQpRNq1wgzwWb12hVIPOpcZOZdpHTc0GM6T1fm99jU3nZ8ryX79BkJO89woBXFzUme9MCRoubksTIKU2P4DSaG32+cb7y93ktwdVI/n7vXGHZNCuRd2a6teVUogf89cTE+ZKO3Tk81j38c087W3Xc/5GRF9932P5T4A0vwEkzAGPQIFmHAAAAABJRU5ErkJggg==';   // logo original da Provou Levou (o mesmo do rodapé do provador)
    function cssModal() {
        var tinta = V('cor_tinta', '#3a2e26'), linha = V('cor_linha', '#e3d6cb'), sup = V('cor_superficie', '#f5efe9'), p = V('cor_primaria', tinta);
        // tons de apoio (marrons do Clássico Barch por padrão; a ótica demo troca pela paleta da Provou)
        var destaque = V('cor_destaque', '#9a6a4b'), txt2 = V('cor_texto2', '#6b5e55'), txt3 = V('cor_texto3', '#8b8079');
        var fonte = FONTE_LOJA || 'system-ui,-apple-system,"Segoe UI",sans-serif';
        return '.ov{background:rgba(240,238,235,.96);display:flex;align-items:center;justify-content:center;overflow-y:auto}' +
            '.pn{position:relative;top:auto;right:auto;height:auto;max-height:96vh;width:440px;max-width:92vw;transform:translateY(14px);opacity:0;transition:transform .32s cubic-bezier(.22,1,.36,1),opacity .25s;' +
                'box-shadow:0 32px 80px rgba(0,0,0,.18),0 0 0 1px rgba(0,0,0,.06);font-family:' + fonte + ';color:' + tinta + '}' +
            '.ov.on .pn{transform:none;opacity:1}' +
            '.topo{display:flex;flex-direction:column;align-items:center;gap:10px;padding:26px 28px 20px;border-bottom:1px solid ' + linha + ';text-align:center}' +
            '.topo h1{margin:0;font-size:19px;font-weight:400;letter-spacing:.3px;line-height:1;color:' + tinta + '}.topo img{height:54px;width:auto;max-width:70%;object-fit:contain}' +
            '.ctx{display:flex;align-items:center;gap:11px;margin:16px 52px 0 20px;padding:8px 12px 8px 8px;background:' + sup + ';border:1px solid ' + linha + ';border-radius:14px}' +
            '.ctx img{width:46px;height:46px;border-radius:10px;object-fit:cover;flex:none;background:#fff}.ctx-ic{width:46px;height:46px;border-radius:10px;display:grid;place-items:center;background:#fff;color:' + tinta + ';flex:none}' +
            '.ctx span{display:grid;gap:1px;min-width:0}.ctx small{font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:' + destaque + '}.ctx b{font-size:13px;font-weight:600;color:' + tinta + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.mapa{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:4px 0 18px}.mapa div{display:grid;justify-items:center;gap:5px;text-align:center;font-size:10.5px;font-weight:600;color:' + txt2 + ';line-height:1.25}' +
            '.mapa i{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-weight:800;font-size:12px;background:' + sup + ';color:' + tinta + ';border:1px solid ' + linha + '}' +
            '.passos{display:flex;gap:6px;padding:16px 52px 0 20px}.passos i{flex:1;height:3px;border-radius:3px;background:' + linha + '}.passos i.on{background:' + tinta + '}' +
            '.hd{border-bottom:0;text-align:center;padding:16px 40px 6px}.hd h2{margin:0;font-size:15px;font-weight:600;letter-spacing:2px;text-transform:uppercase;line-height:1.35;color:' + tinta + '}' +
            '.hd p{color:' + txt3 + ';font-size:13px;margin-top:6px}.hd{position:static}.x{top:12px;right:12px;color:#999;z-index:2}.op .ds,.ln .ds{color:' + txt2 + '}' +
            '.bd{padding:12px 24px 22px}.back{color:' + txt3 + '}.back:hover{color:' + tinta + '}' +
            '.op,.dc,.ln,.tb{border-color:' + linha + '}.op:hover,.op.on,.dc:hover{border-color:' + tinta + ';box-shadow:none}.op.on{box-shadow:0 0 0 1px ' + tinta + ' inset}' +
            '.op .nm{color:' + tinta + '}.op .pr,.ln .vl{color:' + tinta + '}.selo{background:' + tinta + '}' +
            '.btn{background:' + p + ';border-radius:12px}.btn.sec{background:' + sup + ';color:' + tinta + '}select,.fld input{background:' + sup + ';border-color:' + linha + '}' +
            '.ft{border-top:1px solid ' + linha + '}' +
            '.pw{display:flex;align-items:center;justify-content:center;gap:6px;padding:12px 20px;background:' + sup + ';border-top:1px solid ' + linha + ';text-decoration:none;color:#999;font-size:10px;letter-spacing:1.5px}' +
            '.pw img{height:20px;width:auto;opacity:.75}' +
            /* selos e Powered by (23/10/2026, Lucas): 3 colunas com ícone em círculo, texto curto embaixo; assinatura mais discreta */
            '.ft{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));gap:10px;padding:14px 18px 16px;background:#fff;color:' + tinta + '}' +
            '.ft span{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:7px;text-align:center;font-size:11px;font-weight:600;line-height:1.3;letter-spacing:.01em;color:' + txt2 + '}' +
            '.ft span svg{width:17px;height:17px;padding:9px;box-sizing:content-box;border-radius:50%;background:' + sup + ';border:1px solid ' + linha + ';color:' + tinta + ';flex:none}' +
            '.pw{padding:10px 20px 12px;background:#fff;color:#a8a29e;font-size:9px;letter-spacing:2px;text-transform:uppercase;gap:8px}' +
            '.pw img{height:15px;opacity:.55;transition:opacity .2s}.pw:hover img{opacity:1}' +
            '.selo{color:#fff!important;-webkit-text-fill-color:#fff;font-weight:800;letter-spacing:.06em}' +
            '.zfl{bottom:146px}' +
            /* mais arredondado (pedido do Lucas, 19/10) */
            '.pn{border-radius:26px;overflow:hidden}.topo img{border-radius:12px}' +
            '.op,.dc,.ln,.tb,.up{border-radius:20px}.op img{border-radius:14px}.okb,.dnp,.fi{border-radius:16px}' +
            '.btn{border-radius:999px}select,.fld input{border-radius:12px}.selo{border-radius:999px}.zfl{width:50px;height:50px}' +
            '@media(max-width:767px){.ov{align-items:stretch}.pn{width:100%;max-width:100%;max-height:none;min-height:100%;border-radius:0;transform:translateY(24px)}}' +
            /* visual.abertura = 'lateral': mesmo visual, mas abre como gaveta pela direita (pedido da Barch, 20/10/2026) */
            (V('abertura', '') === 'lateral' ? '.ov{justify-content:flex-end;align-items:stretch;background:rgba(30,22,18,.42)}' +
                '.pn{width:min(460px,100%);max-width:100%;height:100%;max-height:none;border-radius:0;opacity:1;transform:translateX(100%);transition:transform .34s cubic-bezier(.22,1,.36,1);box-shadow:-12px 0 44px rgba(20,14,10,.2)}' +
                '.ov.on .pn{transform:none}' +
                '@media(max-width:767px){.pn{width:100%;border-radius:0;transform:translateX(100%)}}' : '');
    }
    function passos(feito, total) {
        var el = sh && sh.querySelector('.passos'); if (!el) return;
        var h = ''; for (var k = 0; k < total; k++) h += '<i class="' + (k <= feito ? 'on' : '') + '"></i>'; el.innerHTML = h;
    }
    function restante(i) {   // quantas telas ainda vêm, seguindo as escolhas feitas (ou a 1ª opção) até a receita / fim
        var es = etapas(), n = 0, g = 0;
        while (i < es.length && g++ < 40) {
            var e = es[i]; if (!vale(e)) { i++; continue; }
            n++; if (e.tipo === 'receita') break;
            var ops = (e.opcoes || []).filter(function (x) { return x && x.ativo !== false; }), sel = st.sel[e.id], o = ops[0];
            if (sel) o = ops.filter(function (x) { return String(x.id) === sel.op; })[0] || o;
            if (!o) break; var a = o.acao || 'seguir';
            if (a === 'finalizar' || a === 'so_armacao' || a === 'aviso') break;
            if (a === 'ir_para') { var k = es.findIndex(function (x) { return String(x.id) === String(o.destino); }); i = k !== -1 ? k : i + 1; } else i++;
        }
        return n;
    }
    function monta() {
        if (host) return;
        var fonte = V('fonte', 'Onest');
        if (!document.getElementById('pll-fonte')) {
            var lk = document.createElement('link'); lk.id = 'pll-fonte'; lk.rel = 'stylesheet';
            lk.href = 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(fonte).replace(/%20/g, '+') + ':wght@400;600;700;800&display=swap';
            document.head.appendChild(lk);
        }
        try { FONTE_LOJA = getComputedStyle(document.body).fontFamily || ''; } catch (e) {}
        host = document.createElement('div'); host.id = 'pll-host'; document.body.appendChild(host);
        sh = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
        sh.innerHTML = '<style id="s">' + css() + NOZOOM + '</style><div class="ov"><div class="pn" role="dialog" aria-modal="true">' +
            (function () { var v = L.visual || {}, t = String(v.titulo_topo || '').trim(), lg = String(v.logo || '').trim();   // topo só se tiver título ou logo
                return t || lg ? '<div class="topo">' + (t ? '<h1>' + esc(t) + '</h1>' : '') + (lg ? '<img src="' + esc(lg) + '" alt="">' : '') + '</div>' : ''; })() +
            (DIV() ? '<div class="esq">' + (V('logo_lateral', '') ? '<img class="lg" src="' + esc(V('logo_lateral', '')) + '" alt="">' : '') + (fotoArmacao() ? '<img class="ft2" src="' + esc(fotoArmacao()) + '" alt="">' : '') + '<b>' + esc(produtoNome()) + '</b><em class="pa"></em></div><div class="faixa">' + esc(V('faixa', '')) + '</div><div class="total"></div>' : '') +
            '<div class="ctx">' + (fotoArmacao() ? '<img src="' + esc(fotoArmacao()) + '" alt="">' : '<span class="ctx-ic">' + IC.oculos + '</span>') + '<span><small>' + esc(T('ctx_rotulo', 'Lentes para a sua armação')) + '</small><b>' + esc(produtoNome()) + '</b>' + (DIV() ? '<em class="pa"></em>' : '') + '</span></div>' +
            '<div class="passos"></div>' +
            '<div class="hd"><h2></h2><p></p><button class="x" aria-label="Fechar">' + IC.fechar + '</button></div><div class="bd"></div><div class="ft"></div>' +
            '<a class="pw" href="https://provoulevou.com.br?utm_source=widget&utm_medium=lojista&utm_campaign=' + encodeURIComponent(LOJA) + '" target="_blank" rel="noopener"><span>Powered by</span><img src="' + LOGO_PL + '" alt="Provou Levou"></a></div></div>';
        ui.ov = sh.querySelector('.ov'); ui.h = sh.querySelector('.hd h2'); ui.s = sh.querySelector('.hd p'); ui.b = sh.querySelector('.bd'); ui.f = sh.querySelector('.ft');
        sh.querySelector('.x').addEventListener('click', fecha);
        ui.ov.addEventListener('click', function (e) { if (e.target === ui.ov) fecha(); });
        ui.b.addEventListener('click', clique);
        ui.b.addEventListener('change', muda);
        ui.t = sh.querySelector('.total'); if (ui.t) ui.t.addEventListener('click', clique);
        rodape();
    }
    function rodape() {
        var v = L.visual || {}, sel = Array.isArray(v.selos) ? v.selos : [];
        var h = v.selos_ativo === false ? '' : sel.filter(function (s) { return s && String(s.texto || '').trim(); }).map(function (s) { return '<span>' + (ICONE_SELO[s.icone] || IC.escudo) + esc(s.texto) + '</span>'; }).join('');
        ui.f.innerHTML = h; ui.f.style.display = h ? '' : 'none';
        var velho = sh.querySelector('.zfl'); if (velho) velho.remove();
        if (ZAP && v.whatsapp_flutuante !== false) {
            var a = document.createElement('a'); a.className = 'zfl'; a.target = '_blank'; a.rel = 'noopener'; a.href = 'https://wa.me/' + ZAP + '?text=' + encodeURIComponent('Olá! Preciso de ajuda para escolher minhas lentes.');
            a.setAttribute('aria-label', 'Falar no WhatsApp'); a.innerHTML = IC.zap; a.setAttribute('data-a', 'zapflut');
            sh.querySelector('.pn').appendChild(a);
            a.addEventListener('click', function (e) { if (PREVIEW) { e.preventDefault(); } track('whatsapp', { de: 'botao_flutuante' }); });
        }
    }
    function abre() {
        monta(); zera(); pintaArmacao();
        ui.ov.classList.add('on'); document.documentElement.style.overflow = 'hidden';
        track('abriu', { origem: 'botao_produto' });
        // 03/11/2026 (Lucas): quem já deixou o WhatsApp no provador não vê a captura. Só pula com celular de verdade (DDD + 9 + 8 dígitos, sem número repetido)
        var d = foneSalvo();
        if (!PREVIEW && /^[1-9]{2}9\d{8}$/.test(d) && !/^(\d)\1+$/.test(d.slice(3)) && d.slice(2) !== '912345678' && d.slice(2) !== '987654321') { st.rx.zap = mascara(d); st.zapTela = true; track('telefone', { origem: 'provador' }); mostra(primeira(0)); return; }
        telaZap();
    }
    function fecha() { if (!ui.ov) return; ui.ov.classList.remove('on'); document.documentElement.style.overflow = ''; if (!/carrinho/.test(st.ultimo)) track('saiu', { ultimo_step: st.ultimo }); }
    function primeira(i) { var es = etapas(); while (i < es.length && !vale(es[i])) i++; return i; }
    function cab(t, s) { if (ui.t) { ui.t.classList.remove('on'); ui.t.innerHTML = ''; } ui.h.innerHTML = rico(t); ui.s.innerHTML = rico(s || ''); ui.s.style.display = String(s || '').trim() ? '' : 'none'; }
    var voltarHtml = function (acao) { return '<button class="back" data-a="' + (acao || 'voltar') + '">' + IC.voltar + ' Voltar</button>'; };

    /* ---------- WhatsApp no começo (19/10/2026): como nas outras lojas. O telefone segue em todos os passos
       (lentes_funnel), e é por ele que o lead entra no CRM (rodízio) e nas automações da loja. ---------- */
    function foneSalvo() { try { return String(localStorage.getItem('pl_last_phone') || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); } catch (e) { return ''; } }
    function telaZap() {
        st.zapTela = true;
        if (!st.pediuTel) { st.pediuTel = true; track('pediu_telefone', {}); }
        cab(T('zap_titulo', 'Vamos montar as lentes do seu óculos'), T('zap_sub', 'São 3 passos rápidos. Para começar, deixe seu WhatsApp: guardamos a sua escolha e te ajudamos se precisar.'));
        passos(0, 1 + restante(primeira(0)) + 1);
        var f = foneSalvo();
        ui.b.innerHTML = (MODAL() ? '<div class="mapa"><div><i>1</i>Tipo de lente e tratamento</div><div><i>2</i>Sua receita</div><div><i>3</i>Lente indicada e preço</div></div>' : '') +
            '<div class="fld"><label>Seu WhatsApp com DDD *</label><input type="tel" data-rx="zap" inputmode="numeric" autocomplete="tel" placeholder="(11) 99999-9999" maxlength="15" value="' + esc(f ? mascara(f) : '') + '"></div>' +
            '<div class="err" data-erro hidden></div><button type="button" class="btn" data-a="zapok">Começar a escolher as lentes</button>';
        ui.b.scrollTop = 0;
        avisaPrevia('telefone');
        var inp = ui.b.querySelector('input'); if (inp && !PREVIEW) setTimeout(function () { try { inp.focus(); } catch (e) {} }, 350);
        if (inp) inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); zapOk(); } });
    }
    function zapOk() {
        var v = String((ui.b.querySelector('[data-rx="zap"]') || {}).value || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
        if (!/^[1-9]{2}9?\d{8}$/.test(v) || /^(\d)\1+$/.test(v.slice(2))) return erro('Informe um celular válido com DDD.');
        st.rx.zap = mascara(v);
        try { localStorage.setItem('pl_last_phone', v); } catch (e) {}
        track('telefone', { origem: 'fluxo_lentes' });
        mostra(primeira(0));
    }

    /* ---------- telas ---------- */
    function mostra(i) {
        var es = etapas(), e = es[i];
        if (!e) return busca();
        st.idx = i;
        if (e.tipo === 'receita' && !st.rx.passo) st.rx.passo = 'decisao';
        track('etapa', { etapa: e.nome || e.titulo, etapa_id: e.id });
        cab(e.titulo, e.subtitulo);
        passos(st.hist.length + 1, st.hist.length + 1 + restante(i) + 1 + (medidorOpcional() ? 1 : 0));
        var h = '';
        var subRx = e.tipo === 'receita' && st.rx.passo !== 'decisao';
        if (st.hist.length || subRx) h += voltarHtml(subRx ? 'rxvolta' : 'voltar');
        else if (st.zapTela) h += voltarHtml('zapvolta');
        if (e.tipo === 'receita') h += telaReceita(e);
        else if (DIV()) h += telaCartoes(e);
        else {
            h += '<div class="ops">';
            (e.opcoes || []).filter(function (o) { return o && o.ativo !== false && String(o.nome || '').trim(); }).forEach(function (o) {
                var on = st.sel[e.id] && st.sel[e.id].op === String(o.id);
                h += '<button type="button" class="op' + (on ? ' on' : '') + '" data-a="op" data-op="' + esc(o.id) + '">' +
                    (String(o.selo || '').trim() ? '<span class="selo">' + esc(o.selo) + '</span>' : '') +
                    (e.fotos && String(o.img || '').trim() ? '<img src="' + esc(o.img) + '" alt="" class="' + (e.formato === 'circulo' ? 'c' : '') + '">' : '') +
                    '<span class="tx"><span class="nm">' + esc(o.nome) + '</span>' +
                    (String(o.desc || '').trim() ? '<span class="ds">' + rico(o.desc) + '</span>' : '') +
                    (String(o.prazo || '').trim() ? '<span class="pz">' + IC.relogio + esc(o.prazo) + '</span>' : '') + '</span>' +
                    (String(o.preco || '').trim() ? '<span class="pr">' + esc(o.preco) + '</span>' : '') + '</button>';
            });
            h += '</div>';
        }
        // 11/11/2026: redesenho da MESMA tela (anexou arquivo, receita lida, DNP medida) mantém a rolagem; tela nova volta ao topo.
        var _tela = i + '|' + (e.tipo === 'receita' ? st.rx.passo : ''), _y = ui.b.scrollTop;
        ui.b.innerHTML = h; ui.b.scrollTop = (_tela === st._tela) ? _y : 0; st._tela = _tela;
        if (DIV() && e.marcar) pintaTotal(e);
        avisaPrevia(e.id);
    }
    function avanca(e, o) {
        // seleções de etapas que saíram do caminho são descartadas
        var no = {}; st.hist.concat([st.idx]).forEach(function (i) { var x = etapas()[i]; if (x && st.sel[x.id]) no[x.id] = st.sel[x.id]; });
        st.sel = no;
        st.sel[e.id] = { op: String(o.id), tag: o.tag || '', nome: o.nome, etapa: e.nome || e.titulo, dnp: !!o.dnp };
        crmEscolha(e, o);
        st.hist.push(st.idx);
        if (o.grau) { st.rx.dados = { od_esf: o.grau, oe_esf: o.grau }; st.rx.metodo = 'leitura'; st.rx.leitura = o.nome; }
        else if (DIV() && etapas().indexOf(e) === 0) { st.rx.dados = {}; st.rx.metodo = null; }
        var a = o.acao || 'seguir';
        if (a === 'finalizar') { st.rx.metodo = st.rx.metodo || 'ignorado'; return busca(); }
        if (a === 'so_armacao') return soArmacao();
        if (a === 'aviso') return aviso();
        var es = etapas(), prox = st.idx + 1;
        if (a === 'ir_para' && o.destino != null) { var k = es.findIndex(function (x) { return String(x.id) === String(o.destino); }); if (k !== -1) prox = k; }
        prox = primeira(prox);
        mostra(prox);
    }
    /* Passos com os nomes que o CRM de lentes já entende (os mesmos das outras lojas), 20/10/2026:
       1ª pergunta = visao; pergunta de tratamento = tratamento; as demais = etapa_extra (aparecem nas respostas do lead). */
    function crmEscolha(e, o) {
        var base = { etapa: e.nome || e.titulo, opcao: o.nome, tag: o.tag || null }, txt = norm((e.nome || '') + ' ' + (e.titulo || ''));
        if (etapas().indexOf(e) === 0) {
            var t = norm(o.nome + ' ' + (o.tag || ''));
            base.visao = o.crm || (/descanso|sem grau/.test(t) ? 'descanso' : /multifocal/.test(t) ? 'multifocal' : /monofocal|simples/.test(t) ? 'simples' : o.nome);
            return track('visao', base);
        }
        if (/tratamento/.test(txt)) {
            var n = norm(o.nome);
            base.trat = o.crm || (/sem antirreflexo/.test(n) ? 'nenhum' : /filtro|azul/.test(n) ? 'blue' : /^apenas|^antirreflexo$/.test(n) ? 'antirreflexo' : o.nome);
            return track('tratamento', base);
        }
        base.pergunta = e.titulo || e.nome; base.resposta = o.nome;
        track('etapa_extra', base);
    }
    function volta() {
        if (!st.hist.length) return;
        st.rx.passo = null;
        mostra(st.hist.pop());
    }

    function cfgRx(e) {
        var r = e.receita || {}, c = r.colunas || {};
        var col = function (k, on, mn, mx) { var x = c[k] || {}; return { on: x.ativo !== undefined ? x.ativo !== false : on, min: num(x.min) != null ? num(x.min) : mn, max: num(x.max) != null ? num(x.max) : mx }; };
        var multi = DIV() && escolhas().some(function (s) { return /multi/.test(s.tag || ''); });
        return {
            manual: r.manual !== false, upload: r.upload !== false, whatsapp: r.whatsapp !== false, pular: r.pular !== false,
            grauObrig: !!r.grau_obrigatorio, uploadObrig: !!r.upload_obrigatorio,
            esf: col('esf', true, -20, 20), cil: col('cil', true, -10, 0), eixo: col('eixo', true, 0, 180), add: (function (x) { if (DIV()) x.on = multi; return x; })(col('add', true, 0.75, 4))
        };
    }
    function opcoesGrau(id, mn, mx, passo, val, inteiro) {
        var h = '<select data-rx="' + id + '"><option value="">Sel.</option>';
        if (mn > mx) { var t = mn; mn = mx; mx = t; }
        for (var i = 0, v = mn; v <= mx + 1e-9; i++, v = mn + i * passo) {
            var r = Math.round(v * 100) / 100, txt = inteiro ? String(r) : (r > 0 ? '+' : '') + r.toFixed(2).replace('.', ',');
            var s = val !== '' && val != null && Math.abs(Number(val) - r) < 0.001 ? ' selected' : '';
            h += '<option value="' + r + '"' + s + '>' + txt + '</option>';
        }
        return h + '</select>';
    }
    function n1(x) { return Number(x).toFixed(1).replace('.', ','); }
    function caixaMedidor() {
        var m = st.rx.dnp;
        if (m) return '<div class="dnp ok"><b>' + IC.ok + ' DNP medida pela câmera</b><p>DP ' + n1(m.dp) + ' mm · OD ' + n1(m.od) + ' mm · OE ' + n1(m.oe) + ' mm</p>' +
            '<button type="button" class="mdl" data-a="dnpmede">Medir de novo</button></div>';
        return '<div class="dnp"><b>' + rico(T('dnp_titulo', 'Precisamos da sua DNP (distância das pupilas)')) + '</b>' +
            '<p>Meça agora pela câmera do celular ou do computador, em cerca de 1 minuto. Você vai precisar de um cartão de banco.</p>' +
            '<button type="button" class="btn mdb" data-a="dnpmede">Medir minha DNP agora</button>' +
            '<p class="mdo">Ou anexe abaixo uma foto que mostre a DNP, junto com a receita.</p></div>';
    }
    // 11/11/2026: caixa da DNP opcional nas cores do próprio fluxo (cartões .dc), não no amarelo de aviso
    function temaDnp() {
        var tinta = V('cor_tinta', '#3a2e26');
        return { tinta: tinta, linha: V('cor_linha', '#e3d6cb'), sup: V('cor_superficie', '#f5efe9'), p: V('cor_primaria', tinta),
            on: V('cor_texto_botao', '#ffffff'), fundo: V('cor_fundo', '#ffffff'), fonte: V('fonte', 'Onest') };
    }
    function caixaDnpEstilo(t) { return 'background:' + t.sup + ';border:1.5px solid ' + t.linha + ';border-radius:20px;padding:16px;margin-bottom:12px;color:' + t.tinta; }
    // 11/11/2026: celular dava ZOOM ao tocar. iPhone amplia campo com letra < 16px ao focar, e toque duplo rápido amplia a página.
    // No toque: campos com 16px e sem atraso/zoom de toque duplo nos botões e opções. No computador nada muda.
    var NOZOOM = '@media (pointer:coarse){input,select,textarea{font-size:16px!important}' +
        '.tb select{-webkit-appearance:none;appearance:none;text-align:center;text-align-last:center;padding:0 2px!important}.tr{grid-template-columns:34px repeat(var(--n),minmax(0,1fr))!important;gap:5px!important}}' +
        'button,select,input,label,a,.op,.dc,.up,[data-a],[role=button]{touch-action:manipulation;-webkit-tap-highlight-color:transparent}' +
        '.ov,.pn,.bd{touch-action:pan-y}';
    function caixaMedidorOpcional() {
        if (st.rx.medAberto) return caixaMedidorAberto();
        var t = temaDnp(), m = st.rx.dnp;
        if (m) return '<div class="dnp-opc" style="display:flex;align-items:center;gap:10px;border:1px solid ' + t.linha + ';background:' + t.sup + ';border-radius:14px;padding:10px 12px;margin:0 0 12px;color:' + t.tinta + ';font-size:13px;line-height:1.35">' +
            '<span style="display:flex">' + IC.ok + '</span><span style="flex:1"><b style="font-weight:600">DNP medida</b> · DP ' + n1(m.dp) + ' · OD ' + n1(m.od) + ' · OE ' + n1(m.oe) + ' mm</span>' +
            '<button type="button" data-a="dnpmede" style="background:none;border:0;padding:0;color:' + t.tinta + ';font:inherit;font-size:12px;text-decoration:underline;opacity:.75;cursor:pointer">Refazer</button></div>';
        // 11/11/2026 (Lucas): versão SUTIL — uma linha discreta, sem botão grande
        var olho = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>';
        return '<button type="button" data-a="dnpmede" class="dnp-opc" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:none;border:1px dashed ' + t.linha + ';border-radius:14px;padding:10px 12px;margin:0 0 12px;color:' + t.tinta + ';font:inherit;cursor:pointer">' +
            '<span style="display:flex;opacity:.75">' + olho + '</span>' +
            '<span style="flex:1;font-size:13px;line-height:1.35"><b style="font-weight:600">Medir minha DNP pela câmera</b> <span style="opacity:.6">(opcional)</span><br><span style="opacity:.6;font-size:12px">Em 1 minuto, com um cartão de banco</span></span>' +
            '<span style="opacity:.5;font-size:16px">›</span></button>';
    }
    function telaReceita(e) {
        var c = cfgRx(e), dnp = pedeDnp(), h = '', d = st.rx.dados || {};
        if (st.rx.passo === 'decisao') {
            if (c.manual) h += '<button type="button" class="dc" data-a="rxtabela">' + IC.teclado + '<span><h4>Preencher grau manualmente</h4><p>Selecione os dados da sua receita agora.</p></span></button>';
            var obg = dnp ? '<span class="obg">' + 'Obrigatório: receita + foto da DNP' + '</span>' : (c.uploadObrig ? '<span class="obg">Envio obrigatório</span>' : '');
            if (c.upload || dnp || c.uploadObrig) h += '<button type="button" class="dc" data-a="rxupload">' + IC.camera + '<span><h4>Anexar foto da receita</h4><p>Tire uma foto ou envie um arquivo.</p>' + obg + '</span></button>';
            if (c.whatsapp && !dnp && !c.uploadObrig) h += '<button type="button" class="dc zp" data-a="rxzap">' + IC.zap.replace('width="22" height="22"', 'width="30" height="30"') + '<span><h4>Enviar depois por WhatsApp</h4><p>Compre agora, envie a receita depois.</p></span></button>';
            // 11/11/2026 (Lucas): "Pular esta etapa" VISÍVEL, como cartão igual aos outros (antes era um link no fim da tela)
            if (c.pular && !dnp && !c.uploadObrig && !c.grauObrig) h += '<button type="button" class="dc" data-a="rxpula">' + IC_PULAR + '<span><h4>Pular esta etapa</h4><p>Te chamamos no WhatsApp utilizado na compra.</p></span></button>';
        } else if (st.rx.passo === 'tabela') {
            var cols = [['esf', 'Esf.', 0.25], ['cil', 'Cil.', 0.25], ['eixo', 'Eixo', 1], ['add', 'Add', 0.25]].filter(function (k) { return c[k[0]].on; });
            if (c.grauObrig) h += '<div class="err" style="text-align:left">A tabela de graus é obrigatória.</div>';
            h += '<div class="tb" style="--n:' + cols.length + '"><div class="tr"><span></span>' + cols.map(function (k) { return '<span class="th">' + k[1] + '</span>'; }).join('') + '</div>';
            [['od', 'OD', 'Dir.'], ['oe', 'OE', 'Esq.']].forEach(function (o) {
                h += '<div class="tr"><span class="eye">' + o[1] + '<small>' + o[2] + '</small></span>' + cols.map(function (k) {
                    var x = c[k[0]]; return opcoesGrau(o[0] + '_' + k[0], x.min, x.max, k[2], d[o[0] + '_' + k[0]], k[0] === 'eixo');
                }).join('') + '</div>';
            });
            h += '</div><div class="err" data-erro hidden></div><button type="button" class="btn" data-a="rxtabok">Avançar</button>';
        } else if (st.rx.passo === 'upload') {
            if (dnp) h += '<div class="dnp"><b>' + rico(T('dnp_titulo', 'Precisamos da sua DNP (distância das pupilas)')) + '</b>' + rico(T('dnp_sub', 'Anexe a foto que mostra a DNP junto com a foto da receita.')) + '</div>';
            h += '<div class="fld"><label>Seu nome completo *</label><input type="text" data-rx="nome" autocomplete="name" placeholder="Ex.: João da Silva" value="' + esc(st.rx.nome) + '"></div>' +
                '<div class="fld"><label>Seu WhatsApp *</label><input type="tel" data-rx="zap" inputmode="numeric" autocomplete="tel" placeholder="(11) 99999-9999" value="' + esc(st.rx.zap) + '"></div>';
            if (st.rx.arquivos.length < 3) h += '<input type="file" data-rx="arq" accept=".jpg,.jpeg,.png,.pdf,image/*,application/pdf" multiple hidden><div class="up" data-a="rxarq" role="button" tabindex="0">' + IC.camera + '<b>Anexar arquivo (' + st.rx.arquivos.length + '/3)</b><span>Envie até 3 fotos da sua receita ou documento.</span></div>';
            st.rx.arquivos.forEach(function (a, i) { h += '<div class="fi"><span>' + IC.ok + ' ' + esc(a.nome) + (a.lendo ? ' · lendo…' : '') + '</span><button type="button" data-a="rxdel" data-i="' + i + '" aria-label="Remover">' + IC.lixo + '</button></div>'; });
            h += '<div class="err" data-erro hidden></div>';
            if (st.rx.arquivos.length) h += '<button type="button" class="btn" data-a="rxupok">Confirmar imagens</button>';
            else if (dnp || c.uploadObrig) h += '<div class="err">O envio de pelo menos 1 arquivo é obrigatório.</div>';
        }
        return h;
    }
    function erro(msg) { var el = ui.b.querySelector('[data-erro]'); if (el) { el.textContent = msg; el.hidden = false; } else if (!PREVIEW) alert(msg); }
    function mascara(v) { v = String(v).replace(/\D/g, '').slice(0, 11); if (v.length > 2) v = '(' + v.slice(0, 2) + ') ' + v.slice(2); if (v.length > 10) v = v.slice(0, 10) + '-' + v.slice(10); return v; }
    // 11/11/2026: depois de anexar (e quando a leitura termina) a tela fica no anexo, mostrando o arquivo e o "Confirmar imagens".
    function mostraAnexo() {
        mostra(st.idx);
        try { var cf = ui.b.querySelector('[data-a="rxupok"]'); if (cf) { var rb = ui.b.getBoundingClientRect(), rc = cf.getBoundingClientRect(); if (rc.bottom > rb.bottom) ui.b.scrollTop += rc.bottom - rb.bottom + 12; } } catch (e) {}
    }
    function lerArquivo(file) {
        var item = { nome: file.name || 'arquivo', lendo: true };
        st.rx.arquivos.push(item);
        var rd = new FileReader();
        rd.onload = function () {
            var b64 = String(rd.result).split(',')[1], mime = file.type || 'image/jpeg';
            var caminho = LOJA + '/' + sid() + '/' + Date.now() + '.' + ((mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg'));   // onde o leitor salva (bucket receitas)
            item.caminho = caminho;
            fetch(WEBHOOK_RECEITA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: b64, mime: mime, path: caminho }) })
                .then(function (r) { return r.json(); }).then(function (r) {
                    item.lendo = false; item.url = r && (r.url || r.path) || null;
                    var dd = r && r.ok && r.dados || null;
                    if (dd) { item.lido = dd; st.rx.lidos.push(dd); }
                    track('receita_lida', { ok: !!dd, confianca: dd && dd.confianca || null, arq: caminho, nome: st.rx.nome || null });   // arq = botão "Ver receita" na dash
                    if (st.rx.passo === 'upload') mostraAnexo();
                }).catch(function () { item.lendo = false; if (st.rx.passo === 'upload') mostraAnexo(); });
        };
        rd.readAsDataURL(file);
    }
    function receitaLida() {   // usa o grau lido da foto para conferir os limites das lentes
        var d = null; st.rx.lidos.forEach(function (x) { if (x && (x.odEsf != null || x.oeEsf != null)) d = x; });
        if (!d) return;
        var m = { odEsf: 'od_esf', odCil: 'od_cil', odEixo: 'od_eixo', oeEsf: 'oe_esf', oeCil: 'oe_cil', oeEixo: 'oe_eixo' }, out = {};
        Object.keys(m).forEach(function (k) { if (d[k] != null) out[m[k]] = d[k]; });
        if (d.adicao != null) { out.od_add = d.adicao; out.oe_add = d.adicao; }
        if (!Object.keys(st.rx.dados || {}).some(function (k) { return st.rx.dados[k] !== '' && st.rx.dados[k] != null; })) st.rx.dados = out;
    }
    function fimReceita(metodo) {
        var e = etapas()[st.idx], c = cfgRx(e);
        st.rx.metodo = metodo;
        if (c.grauObrig && metodo !== 'whatsapp' && metodo !== 'ignorado') {
            var d = st.rx.dados || {};
            if (!(d.od_esf || d.od_cil || d.oe_esf || d.oe_cil)) { st.rx.passo = 'tabela'; mostra(st.idx); setTimeout(function () { erro('Para esta lente, a tabela de graus é obrigatória.'); }, 0); return; }
        }
        track('receita_metodo', { metodo: metodo, nome: st.rx.nome || null, whatsapp: String(st.rx.zap || '').replace(/\D/g, '') || null, grau: metodo === 'manual' ? st.rx.dados : null, arquivos: st.rx.arquivos.map(function (a) { return a.caminho || a.url || a.nome; }), nomes_arquivos: st.rx.arquivos.map(function (a) { return a.nome; }), dnp: pedeDnp(), dnp_medida: st.rx.dnp || null });
        st.hist.push(st.idx);
        st.rx.passo = null;
        if (medidorOpcional()) return telaDnp();   // 11/11/2026: DNP é uma ETAPA PRÓPRIA depois da receita (só Monofocal, opcional)
        busca();
    }

    /* ---------- etapa DNP (11/11/2026, Barch): opcional, só Monofocal; o medidor fica embutido na própria tela ---------- */
    var IC_PULAR = '<svg width="30" height="30" style="flex:none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5l8 7-8 7z"/><path d="M19 5v14"/></svg>';
    function telaDnp() {
        st.dnpTela = true; st._tela = 'dnp';
        passos(st.hist.length, st.hist.length + 2);
        cab('Sua DNP', 'Opcional: a distância entre as suas pupilas. Meça agora pela câmera ou pule esta etapa.');
        var m = st.rx.dnp, h = voltarHtml('dnpvolta');
        var op = function (acao, nome, desc) { return '<button type="button" class="op" data-a="' + acao + '"><span class="tx" style="display:block"><span class="nm" style="display:block">' + nome + '</span><span class="ds" style="display:block;margin-top:3px">' + desc + '</span></span></button>'; };
        if (st.rx.medAberto) {   // escolheu medir: medidor embutido na própria etapa
            h += caixaMedidorAberto(true) + '<button type="button" class="pula" data-a="dnpok">Pular esta etapa</button>';
        } else if (m) {          // já mediu
            h += caixaMedidorOpcional() + '<button type="button" class="btn" data-a="dnpok">Continuar</button>';
        } else {                 // escolha, igual às outras etapas
            // 11/11/2026: mesmos cartões com ícone da etapa da receita (.dc)
            var icRegua = '<svg width="30" height="30" style="flex:none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>';
            h += '<button type="button" class="dc" data-a="dnpmede">' + icRegua + '<span><h4>Medir minha DNP agora <span style="font-weight:500;font-size:12px;opacity:.65;margin-left:2px">(opcional)</span></h4><p>Pela câmera do celular ou do computador, em cerca de 1 minuto, com um cartão de banco.</p></span></button>' +
                '<button type="button" class="dc" data-a="dnpok">' + IC_PULAR + '<span><h4>Pular esta etapa</h4><p>Seguir para as lentes indicadas.</p></span></button>';
        }
        ui.b.innerHTML = h; ui.b.scrollTop = 0;
        avisaPrevia('dnp');
    }
    function redesenha() { if (st.dnpTela) telaDnp(); else mostra(st.idx); }

    function busca() {
        passos(99, st.hist.length + 2);
        cab('Analisando sua receita…', 'Buscando a melhor lente para você.');
        ui.b.innerHTML = '<div class="spin"></div><p style="text-align:center;color:#64748b;font-weight:600">Cruzando suas escolhas com o nosso catálogo…</p>';
        if (st.rx.metodo === 'upload') receitaLida();
        setTimeout(function () {
            if (DIV()) return resumo();
            var ls = indicadas();
            track('recomendou', { lente: ls[0] ? ls[0].nome : null, preco: ls[0] ? Number(ls[0].preco) || 0 : 0, lentes: ls.map(function (l) { return l.nome; }), escolhas: escolhas().map(function (s) { return s.nome; }), receita_modo: st.rx.metodo, grau: st.rx.dados || null });
            if (!ls.length) return semLente();
            cab('Suas lentes ideais', 'Escolha uma das opções compatíveis com sua receita.');
            var h = voltarHtml('voltar') + '<div class="okb">' + IC.ok + '<span>' + rico(T('sucesso', 'Sua configuração foi finalizada. Escolha sua lente para adicionar ao carrinho.')) + '</span></div>';
            ls.forEach(function (l, i) {
                h += '<div class="ln"><div class="hh">' + (String(l.img || '').trim() ? '<img src="' + esc(l.img) + '" alt="">' : '<span class="ph"></span>') +
                    '<div><h4>' + esc(l.nome) + '</h4><div class="vl">' + brl(Number(l.preco) || 0) + '</div></div></div>' +
                    (String(l.desc || '').trim() ? '<div class="ds">' + rico(l.desc) + '</div>' : '') +
                    (String(l.prazo || '').trim() ? '<div class="pz">' + IC.relogio + ' Produção: ' + esc(l.prazo) + '</div>' : '') +
                    '<button type="button" class="btn" data-a="compra" data-i="' + i + '">' + esc(T('botao_carrinho', 'ADICIONAR AO CARRINHO')) + '</button></div>';
            });
            st.lentes = ls;
            ui.b.innerHTML = h; ui.b.scrollTop = 0;
            avisaPrevia('resultado');
        }, PREVIEW ? 250 : 700);
    }
    function linkZap(msg) { return ZAP ? 'https://wa.me/' + ZAP + '?text=' + encodeURIComponent(msg) : '#'; }
    function semLente() {
        cab(T('falha_titulo', 'Nenhuma lente encontrada'), '');
        ui.b.innerHTML = '<div class="ctr">' + IC.alerta.replace('fill="currentColor"', 'fill="#ef4444"') + '<div class="sb">' + rico(T('falha_sub', 'Não encontramos lentes compatíveis com sua receita ou seleção no momento. Mas podemos analisar manualmente!')) + '</div>' +
            '<button type="button" class="btn sec" data-a="voltar">Tentar novamente</button>' +
            '<a class="btn zp" data-a="zaplink" target="_blank" rel="noopener" href="' + linkZap('Olá! Não encontrei lentes compatíveis com minha receita. Podem me ajudar? Armação: ' + produtoNome()) + '">' + IC.zap + ' Falar com especialista</a></div>';
        track('sem_lente', { escolhas: escolhas().map(function (s) { return s.nome; }) });
        avisaPrevia('resultado');
    }
    function soArmacao() {
        cab(T('armacao_titulo', 'Apenas armação'), T('armacao_sub', 'Você optou por levar apenas a armação. Clique abaixo para prosseguir.'));
        ui.b.innerHTML = '<div class="ctr"><button type="button" class="btn" data-a="soarm">' + esc(T('armacao_btn', 'Adicionar armação ao carrinho')) + '</button>' + voltarHtml('voltar').replace('class="back"', 'class="back" style="margin:14px auto 0;display:flex"') + '</div>';
        avisaPrevia('so_armacao');
    }
    function aviso() {
        cab(T('aviso_titulo', 'Aviso importante'), T('aviso_sub', 'Entre em contato conosco pelo WhatsApp!'));
        ui.b.innerHTML = '<div class="ctr">' + IC.alerta + '<a class="btn zp" data-a="zaplink" target="_blank" rel="noopener" href="' + linkZap('Olá, gostaria de ajuda com minhas lentes! Armação: ' + produtoNome()) + '">' + IC.zap + ' Falar com especialista</a>' +
            voltarHtml('voltar').replace('class="back"', 'class="back" style="margin:14px auto 0;display:flex"') + '</div>';
        track('aviso', { escolhas: escolhas().map(function (s) { return s.nome; }) });
        avisaPrevia('aviso');
    }

    /* ---------- cliques ---------- */
    function clique(ev) {
        var t = ev.target.closest('[data-a]'); if (!t) return;
        var a = t.getAttribute('data-a'), es = etapas(), e = es[st.idx];
        if (a === 'zaplink') { if (PREVIEW) ev.preventDefault(); track('sem_receita_whatsapp', { de: st.ultimo }); return; }   // "Pediu ajuda" no CRM
        ev.preventDefault();
        if (a === 'voltar') return volta();
        if (a === 'zapvolta') return telaZap();
        if (a === 'zapok') return zapOk();
        if (a === 'rxvolta') { st.rx.passo = 'decisao'; return mostra(st.idx); }
        if (a === 'op') { var o = (e.opcoes || []).filter(function (x) { return String(x.id) === t.getAttribute('data-op'); })[0]; if (o) avanca(e, o); return; }
        if (a === 'marca') {   // 14/12: clicar na opção que já está marcada (a padrão vem marcada) avança, como nas outras telas
            var ja = st.marcada === t.getAttribute('data-op'); st.marcada = t.getAttribute('data-op');
            if (ja) { var oj = (e.opcoes || []).filter(function (x) { return String(x.id) === st.marcada; })[0]; if (oj) return avanca(e, oj); }
            pintaTotal(e); var bc = ui.t && ui.t.querySelector('.btn'); if (bc) { bc.classList.remove('pulsa'); void bc.offsetWidth; bc.classList.add('pulsa'); } return;
        }
        if (a === 'continua') { var om = (e.opcoes || []).filter(function (x) { return String(x.id) === st.marcada; })[0]; if (om) avanca(e, om); return; }
        if (a === 'ilu') { var bx = t.closest('.ilu'), cm = t.getAttribute('data-v') === 'com'; bx.classList.toggle('com', cm); [].forEach.call(bx.querySelectorAll('.tg button'), function (b) { b.classList.toggle('on', b === t); }); bx.querySelector('.leg').textContent = cm ? 'O filtro segura parte da luz azul antes de chegar aos olhos.' : 'A luz azul das telas passa direto pela lente comum.'; return; }
        if (a === 'rxtabela') { st.rx.passo = 'tabela'; st.rx.metodo = 'manual'; return mostra(st.idx); }
        if (a === 'rxupload') { st.rx.passo = 'upload'; st.rx.metodo = 'upload'; return mostra(st.idx); }
        if (a === 'rxzap') { track('sem_receita_whatsapp', { de: 'receita' }); return fimReceita('whatsapp'); }
        if (a === 'rxpula') return fimReceita('ignorado');
        if (a === 'rxtabok') {
            var c = cfgRx(e), d = {};
            [].forEach.call(ui.b.querySelectorAll('select[data-rx]'), function (s) { d[s.getAttribute('data-rx')] = s.value; });
            st.rx.dados = d;
            if (c.grauObrig && !(d.od_esf || d.od_cil || d.oe_esf || d.oe_cil)) return erro('A seleção da tabela de graus é obrigatória para continuar.');
            if (((d.od_cil && Number(d.od_cil) !== 0) && d.od_eixo === '') || ((d.oe_cil && Number(d.oe_cil) !== 0) && d.oe_eixo === '')) { if (c.eixo.on) return erro('Com cilíndrico, preencha também o eixo.'); }
            if (DIV() && !(d.od_esf || d.od_cil || d.oe_esf || d.oe_cil || d.od_add || d.oe_add)) return erro('Preencha o grau de pelo menos um olho. Se não tiver a receita agora, volte e escolha enviar depois.');
            if (DIV() && c.add.on && !(d.od_add || d.oe_add)) return erro('Na lente multifocal, preencha também a adição.');
            if ((c.uploadObrig || pedeDnp()) && !st.rx.arquivos.length) { st.rx.passo = 'upload'; return mostra(st.idx); }
            return fimReceita('manual');
        }
        if (a === 'rxarq') {
            var nome = (ui.b.querySelector('[data-rx="nome"]') || {}).value || '', zap = (ui.b.querySelector('[data-rx="zap"]') || {}).value || '';
            st.rx.nome = nome.trim(); st.rx.zap = zap;
            if (!st.rx.nome || String(zap).replace(/\D/g, '').length < 10) return erro('Preencha seu nome e WhatsApp antes de anexar a foto.');
            var inp = ui.b.querySelector('[data-rx="arq"]'); if (inp) inp.click(); return;
        }
        if (a === 'dnpmede') {
            track('dnp_medidor_abriu', {});
            var urlMed = MEDIDOR + (MEDIDOR.indexOf('?') === -1 ? '?' : '&') + 'retorno=1';
            // a página pode abrir o medidor por cima dela mesma (window.PL_MEDIDOR_ABRE); senão, nova aba
            if (typeof window.PL_MEDIDOR_ABRE === 'function') { window.PL_MEDIDOR_ABRE(urlMed); return; }
            abreMedidor();   // 11/11/2026: abre embutido na própria etapa da DNP
            return;
        }
        if (a === 'dnpvolta') { st.dnpTela = false; st.rx.medAberto = false; st.hist.pop(); st.rx.passo = 'decisao'; return mostra(st.idx); }
        if (a === 'dnpok') { track('dnp_etapa', { acao: st.rx.dnp ? 'mediu' : 'pulou' }); st.dnpTela = false; st.rx.medAberto = false; return busca(); }
        if (a === 'dnpfecha') { track('dnp_medidor_fechou', {}); st.rx.medAberto = false; return redesenha();
        }
        if (a === 'rxdel') { st.rx.arquivos.splice(+t.getAttribute('data-i'), 1); return mostra(st.idx); }
        if (a === 'rxupok') {
            if (st.rx.arquivos.some(function (x) { return x.lendo; })) return erro('Aguarde: ainda estamos recebendo o arquivo.');
            return fimReceita(st.rx.metodo === 'manual' ? 'manual' : 'upload');
        }
        if (a === 'compra') {
            var l = (st.lentes || [])[+t.getAttribute('data-i')]; if (!l || t.disabled) return;
            t.disabled = true; var txt = t.textContent; t.textContent = 'Adicionando…';
            track('carrinho', { lente: l.nome, preco: l.preco, receita_modo: st.rx.metodo });
            if (PREVIEW) { t.textContent = 'Na loja, a lente e a armação vão para o carrinho'; return; }
            addLente(l).then(compraArmacao).catch(function () { t.disabled = false; t.textContent = txt; alert('Não conseguimos adicionar a lente ao carrinho. Tente novamente.'); });
            return;
        }
        if (a === 'soarm') { track('so_armacao', { origem: 'fluxo_lentes' }); if (PREVIEW) { t.textContent = 'Na loja, a armação vai para o carrinho'; return; } t.disabled = true; compraArmacao(); return; }
    }
    function muda(ev) {
        var t = ev.target;
        if (t.getAttribute('data-rx') === 'arq') {
            var fs = [].slice.call(t.files || []);
            if (st.rx.arquivos.length + fs.length > 3) return erro('Você pode enviar no máximo 3 arquivos (ex.: receita frente, verso e DNP).');
            for (var i = 0; i < fs.length; i++) {
                if (fs[i].size > 5 * 1024 * 1024) return erro('O arquivo "' + fs[i].name + '" passa de 5 MB.');
                if (!/\.(jpe?g|png|pdf)$/i.test(fs[i].name) && !/^image\//.test(fs[i].type)) return erro('Envie foto (JPG/PNG) ou PDF.');
            }
            fs.forEach(lerArquivo); mostraAnexo(); return;
        }
        if (t.getAttribute('data-rx') === 'nome') st.rx.nome = t.value;
    }
    document.addEventListener('input', function (ev) {
        var t = ev.composedPath ? ev.composedPath()[0] : ev.target;
        if (t && t.getAttribute && t.getAttribute('data-rx') === 'zap') { t.value = mascara(t.value); st.rx.zap = t.value; }
    }, true);

    /* ---------- medidor de DNP DENTRO da tela da receita (iframe na própria caixa), o cliente fecha quando quiser ---------- */
    function abreMedidor() {
        st.rx.medAberto = true; redesenha();
        try { var f = ui.b.querySelector('.medbox'); if (f) f.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {}
    }
    function caixaMedidorAberto(semCab) {
        var t = temaDnp(), h = function (c) { return String(c || '').replace('#', ''); };
        var txt2 = V('cor_texto2', '#6b5e55');
        // na etapa própria (semCab): medidor direto na tela, com botões iguais aos cartões de opção do fluxo
        var fundo = semCab ? t.fundo : t.sup;
        var url = MEDIDOR + (MEDIDOR.indexOf('?') === -1 ? '?' : '&') + 'retorno=1&embed=1&cor=' + h(t.p) + '&borda=' + h(t.linha) + '&fundo=' + h(fundo) + '&sup=' + h(t.fundo) +
            '&texto=' + h(t.on) + '&tinta=' + h(t.tinta) + '&txt2=' + h(txt2) + '&raio=' + (semCab ? 20 : 14) + (semCab ? '&cartoes=1' : '') + '&so_auto=1' + '&fonte=' + encodeURIComponent(t.fonte);
        var iframe = '<iframe src="' + esc(url) + '" title="Medidor de DNP" allow="camera; microphone; autoplay; fullscreen" scrolling="no" style="display:block;width:100%;height:' + (st.rx.medAltura || 170) + 'px;border:0;background:' + fundo + '"></iframe>';
        if (semCab) return '<div class="medbox">' + iframe + '</div>';
        return '<div class="dnp-opc medbox" style="background:' + t.sup + ';border:1px solid ' + t.linha + ';border-radius:14px;padding:8px 10px 10px;margin:0 0 12px;color:' + t.tinta + '">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 2px 6px;font-size:13px">' +
            '<span style="font-weight:600">Medir minha DNP <span style="font-weight:400;opacity:.6">(opcional)</span></span>' +
            '<button type="button" data-a="dnpfecha" style="background:none;border:0;padding:2px 0;color:' + t.tinta + ';font:inherit;font-size:12px;text-decoration:underline;opacity:.75;cursor:pointer">Fechar</button></div>' + iframe + '</div>';
    }




    /* ---------- resultado do medidor de DNP (outra aba, via postMessage) ---------- */
    if (MEDIDOR) window.addEventListener('message', function (ev) {   // altura do medidor embutido
        var d = ev.data || {}; if (d.type !== 'pl-dnp-altura' || !(d.h > 40)) return;
        try { if (new URL(MEDIDOR, location.href).origin !== ev.origin) return; } catch (e) { return; }
        st.rx.medAltura = Math.min(Math.round(d.h) + 2, Math.round(window.innerHeight * 0.9));
        var f = ui.b && ui.b.querySelector('.medbox iframe'); if (f) f.style.height = st.rx.medAltura + 'px';
    });
    if (MEDIDOR) window.addEventListener('message', function (ev) {
        var d = ev.data || {};
        if (d.type !== 'pl-dnp' || !(Number(d.dp) > 40 && Number(d.dp) < 90)) return;
        try { if (new URL(MEDIDOR, location.href).origin !== ev.origin) return; } catch (e) { return; }
        st.rx.dnp = { dp: Number(d.dp), od: Number(d.od), oe: Number(d.oe) };
        track('dnp_medida', st.rx.dnp);
        st.rx.medAberto = false;   // mediu: fecha o medidor na própria tela e mostra a medida
        if (ui.ov && st.dnpTela) telaDnp();
    });

    /* ---------- prévia do painel ---------- */
    function avisaPrevia(et) { if (PREVIEW && window.parent !== window) try { window.parent.postMessage({ type: 'pl-lentes-etapa', etapa: String(et) }, '*'); } catch (e) {} }
    if (PREVIEW) window.addEventListener('message', function (ev) {
        var d = ev.data || {};
        if (d.type === 'pl-lentes-cfg-live' && d.config) {
            CFG = d.config; L = CFG.lista || {}; ZAP = String(L.whatsapp || '').replace(/\D/g, ''); if (ZAP && !/^55/.test(ZAP)) ZAP = '55' + ZAP;
            if (sh) { sh.getElementById ? (sh.getElementById('s').textContent = css()) : 0; rodape(); }
            if (ui.ov && ui.ov.classList.contains('on')) { var es = etapas(); if (st.idx >= es.length) st.idx = 0; mostra(st.idx); }
            atualizaBotao(); estilo();
        } else if (d.type === 'pl-lentes-ir') {
            if (!ui.ov || !ui.ov.classList.contains('on')) abre();
            var es2 = etapas(), k = es2.findIndex(function (x) { return String(x.id) === String(d.etapa); });
            if (k !== -1) { st.hist = []; st.rx.passo = null; mostra(k); }
            else if (d.etapa === 'resultado') busca();
        }
    });

    /* ---------- botão na página do produto (19/10/2026) ----------
       Entra no lugar do botão do Lente Ideal (div.lip-btn-wrapper dentro de .product-actions). Assim o layout de botões
       que já existe no widget-barch.js (18/10, pedido da Mari) monta sozinho: ESCOLHER LENTES E COMPRAR na largura toda,
       COMPRAR SÓ ARMAÇÃO + PROVADOR VIRTUAL lado a lado com contorno. Se o Lente Ideal voltar, o botão dele fica escondido. */
    var botao;
    var OCULOS = '<svg viewBox="0 0 256 256" width="22" height="22" aria-hidden="true" style="flex:none"><path fill="currentColor" d="M200 40a8 8 0 0 0 0 16 16 16 0 0 1 16 16v58.08A44 44 0 0 0 145.68 152h-35.36A44 44 0 0 0 40 130.08V72a16 16 0 0 1 16-16 8 8 0 0 0 0-16 32 32 0 0 0-32 32v104a44 44 0 0 0 87.81 4h32.38A44 44 0 0 0 232 176V72a32 32 0 0 0-32-32ZM68 204a28 28 0 1 1 28-28 28 28 0 0 1-28 28Zm120 0a28 28 0 1 1 28-28 28 28 0 0 1-28 28Z"/></svg>';
    function atualizaBotao() { if (botao) botao.innerHTML = OCULOS + '<span>' + esc(T('botao_abrir', 'ESCOLHER LENTES E COMPRAR')) + '</span>'; }
    function estilo() {
        var p = V('cor_primaria', '#303030'), st = document.getElementById('pll-acoes-css');
        if (!st) { st = document.createElement('style'); st.id = 'pll-acoes-css'; document.head.appendChild(st); }
        st.textContent = '.lip-btn-wrapper:not(.pll-wrap),.btn-lente-ideal-injetado,.plb-lens-btn{display:none!important}' +
            '.pll-wrap{width:100%}' +
            '.pll-btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;height:64px;margin:0;padding:0 16px;border:0;border-radius:10px;background:' + p + ';color:' + V('cor_texto_botao', '#ffffff') + ';font-family:inherit;font-weight:800;font-size:15px;line-height:1.2;letter-spacing:2px;text-transform:uppercase;box-shadow:0 8px 18px rgba(0,0,0,.18);cursor:pointer;transition:transform .12s,filter .15s}' +
            '.pll-btn:hover{filter:brightness(1.12)}.pll-btn:active{transform:scale(.99)}' +
            '@media(max-width:480px){.pll-btn{font-size:13px;letter-spacing:1px}}';
    }
    function insere() {
        var f = formProduto(), buy = f && (f.querySelector('.js-addtocart.js-prod-submit-form,input.js-addtocart,.btn-add-to-cart,[data-component="product.add-to-cart"]') || f.querySelector('.js-addtocart:not(.js-addtocart-placeholder)'));
        if (!buy) return false;
        if (document.querySelector('.pll-btn')) return true;
        estilo();
        var acts = buy.closest('.product-actions') || buy.parentNode;
        var w = document.createElement('div'); w.className = 'lip-btn-wrapper pll-wrap';
        botao = document.createElement('button'); botao.type = 'button'; botao.className = 'pll-btn';
        atualizaBotao();
        botao.addEventListener('click', function (e) { e.preventDefault(); abre(); });
        w.appendChild(botao);
        acts.insertBefore(w, acts.firstChild);
        return true;
    }
    function abreDaVitrine() {   // veio do botão "Escolher lentes" da vitrine (?lentes=1): abre o fluxo e limpa o parâmetro
        try {
            var q = new URLSearchParams(location.search); if (q.get('lentes') !== '1') return;
            q.delete('lentes'); var s = q.toString();
            history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + location.hash);
            setTimeout(abre, 400);
        } catch (e) {}
    }
    if (insere()) abreDaVitrine(); else { var n = 0, iv = setInterval(function () { if (insere()) { clearInterval(iv); abreDaVitrine(); } else if (++n > 40) clearInterval(iv); }, 300); }
    window.__PLL_ABRE = abre;
    if (PREVIEW && window.parent !== window) try { window.parent.postMessage({ type: 'pl-lentes-live-ok' }, '*'); } catch (e) {}   // painel manda as mudanças sem recarregar
})();
