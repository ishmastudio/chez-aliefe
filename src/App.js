// ─────────────────────────────────────────────────────────────────────────
// FICHIER : src/App.js  —  CHEZ ALIEFÊ  —  Version Firebase
// ─────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useRef } from "react";
import { db, storage } from "./firebase";
import {
  doc, getDoc, setDoc, collection, getDocs, addDoc, updateDoc, deleteDoc,
  query, orderBy, limit, onSnapshot,
} from "firebase/firestore";
import { ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";

// ─── CONSTANTES ───────────────────────────────────────────────────────────
const RESTO_NAME      = "CHEZ ALIEFÊ";
// Mots de passe gérés en DB via Firestore (document passwords/main)
const WHATSAPP_NUMBER = "2250778560814"; // ← Remplacez par le vrai numéro WhatsApp du resto (format international sans +)
const DAYS = [
  { id:1, name:"Lundi" },    { id:2, name:"Mardi" },
  { id:3, name:"Mercredi" }, { id:4, name:"Jeudi" },
  { id:5, name:"Vendredi" }, { id:6, name:"Samedi" },
  { id:0, name:"Dimanche" },
];
const RESTO_BANNER = "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=800&q=80";

const PROVERBES = [
  "Un ventre plein, c'est une âme heureuse ! 🍽️",
  "Le meilleur moment pour manger, c'est maintenant. 😄",
  "La nourriture est le meilleur remède contre la faim. 💊",
  "Un bon plat, ça ne se discute pas, ça se mange ! 🤤",
  "Celui qui mange bien travaille bien. Bonne digestion ! 💪",
  "La vie est trop courte pour manger des plats sans saveur. ✨",
  "Le secret du bonheur ? Un bon repas et une bonne sieste. 😴",
  "Mange bien, ris fort, vis longtemps ! 🎉",
  "Les bonnes choses arrivent à ceux qui commandent tôt. ⏰",
  "Ce plat a été préparé avec amour... et du piment. 🌶️",
  "Ton estomac t'a dit merci avant même de goûter. 🙏",
  "Si ce plat était un film, ce serait un chef-d'œuvre. 🎬",
  "Attention : ce repas peut provoquer des sourires involontaires. 😁",
  "Commandé avec sagesse, cuisiné avec passion. 🔥",
  "Ce plat est si bon qu'il mérite un selfie avant de manger. 📸",
];
const getProverbe = () => PROVERBES[Math.floor(Math.random() * PROVERBES.length)];


// ─── DONNÉES PAR DÉFAUT (vides — tout se configure depuis l'admin) ──────────
const DEMO_LIB      = [];
const DEMO_ASSIGN   = {};
const DEMO_SERVICES = [];

// ─── UTILS ────────────────────────────────────────────────────────────────
const todayStr = () => new Date().toLocaleDateString("fr-FR");
const nowStr   = () => new Date().toLocaleTimeString("fr-FR", { hour:"2-digit", minute:"2-digit" });
const uid = () => {
  try { return crypto.randomUUID().replace(/-/g,"").slice(0,9); }
  catch { return Math.random().toString(36).slice(2,9); }
};
const generateServiceCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({length:8}, () => chars[Math.floor(Math.random()*chars.length)]).join("").replace(/(.{4})/,"$1-");
};

// ── Hachage SHA-256 (pour mots de passe) ─────────────────────────────────
async function sha256(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,"0")).join("");
}

// ── Lieux sauvegardés localement ─────────────────────────────────────────
const getSavedLocations = () => { try { return JSON.parse(localStorage.getItem("aliefe_locations")||"[]"); } catch { return []; } };
const saveLocation = (loc) => {
  const prev = getSavedLocations();
  const next = [loc, ...prev.filter(l=>l!==loc)].slice(0,5);
  localStorage.setItem("aliefe_locations", JSON.stringify(next));
};

const formatPrice = (p) => p ? new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(p) : "";

// Retourne la date d'un jour décalé (offset=0 aujourd'hui, 1=demain, etc.)
const getOffsetDate = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d;
};
const offsetDateStr  = (offset) => getOffsetDate(offset).toLocaleDateString("fr-FR");
const offsetDay      = (offset) => getOffsetDate(offset).getDay();
const offsetDayName  = (offset) => {
  const names = ["Dimanche","Lundi","Mardi","Mercredi","Jeudi","Vendredi","Samedi"];
  return names[getOffsetDate(offset).getDay()];
};

// Label relatif pour une date (ex: "Aujourd'hui", "Hier", "Demain", ou la date)
const relativeDateLabel = (dateStr) => {
  if (!dateStr) return "";
  if (dateStr === offsetDateStr(0))  return `Aujourd'hui — ${dateStr}`;
  if (dateStr === offsetDateStr(-1)) return `Hier — ${dateStr}`;
  if (dateStr === offsetDateStr(1))  return `Demain — ${dateStr}`;
  if (dateStr === offsetDateStr(2))  return `Après-demain — ${dateStr}`;
  return dateStr;
};

// ─── FIREBASE HELPERS ─────────────────────────────────────────────────────
async function getConfig() {
  const snap = await getDoc(doc(db, "config", "main"));
  return snap.exists() ? snap.data() : null;
}
async function setConfig(payload) {
  const safe = {};
  if (payload.menu_lib && payload.menu_lib.length > 0) safe.menu_lib = payload.menu_lib;
  if (payload.day_assign && Object.keys(payload.day_assign).length > 0) safe.day_assign = payload.day_assign;
  if (payload.horaires)  safe.horaires  = payload.horaires;
  if (payload.apparence) safe.apparence = payload.apparence;
  if (Object.keys(safe).length === 0) return;
  await setDoc(doc(db, "config", "main"), safe, { merge: true });
}
// Vérification mot de passe via Firestore — comparaison en SHA-256
// Stockage : document passwords/main → {admin:"sha256hash", caisse:"sha256hash"}
// Pour générer un hash : ouvrir la console → sha256("monMotDePasse").then(console.log)
async function checkPassword(role, password) {
  try {
    const snap = await getDoc(doc(db, "passwords", "main"));
    if (!snap.exists()) return false;
    const stored = snap.data()[role] || "";
    // Support hashes SHA-256 (64 chars hex) ET plain text (migration)
    if (stored.length === 64) {
      const hashed = await sha256(password);
      return hashed === stored;
    }
    return stored === password; // rétrocompatibilité plain text
  } catch(e) {
    console.warn("checkPassword error:", e.message);
    return false;
  }
}

async function getOrders(limitCount = 200) {
  // Charger les N commandes les plus récentes pour la performance
  try {
    const q = query(collection(db, "orders"), orderBy("created_at", "desc"), limit(limitCount));
    const snap = await getDocs(q);
    const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    return { rows, error: null };
  } catch(e) {
    return { rows: [], error: e.message };
  }
}

// ── Services (collection dédiée) ──────────────────────────────────────────
async function getServices() {
  try {
    const snap = await getDocs(collection(db, "services"));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }))
                    .sort((a,b) => a.name.localeCompare(b.name));
  } catch(e) {
    console.warn("getServices:", e.message);
    return [];
  }
}
async function upsertService(svc) {
  const code = svc.code || generateServiceCode();
  const data = {
    name:              svc.name,
    code:              code,
    address:           svc.address          || "",
    locations:         svc.locations        || [],
    payment_mode:      svc.paymentMode      || "offert",
    require_matricule: svc.requireMatricule !== false,
    unit_price:        svc.unitPrice        || 0,
    employees:         svc.employees        || [],
    delivery_time:     svc.deliveryTime     || "",
    billing_contact:   svc.billing_contact  || "",
    billing_email:     svc.billing_email    || "",
    billing_phone:     svc.billing_phone    || "",
    billing_address:   svc.billing_address  || "",
    billing_ref:       svc.billing_ref      || "",
    updated_at: new Date().toISOString(),
  };
  if (svc.id) {
    await setDoc(doc(db, "services", svc.id), data, { merge: true });
  } else {
    const newDoc = await addDoc(collection(db, "services"), data);
    return newDoc.id;
  }
}
async function deleteService(id) {
  await deleteDoc(doc(db, "services", id));
}
async function cancelOrderAdmin(id) {
  // Ne JAMAIS supprimer — on marque cancelled pour garder l'historique complet
  await updateDoc(doc(db, "orders", id), { status: "cancelled" });
}
async function updateOrderStatus(id, fields) {
  await updateDoc(doc(db, "orders", id), fields);
}
async function uploadImage(file, path) {
  const fileRef = storageRef(storage, `dishes/${path}`);
  await uploadBytes(fileRef, file);
  return await getDownloadURL(fileRef);
}

// ─── EMPLOYÉS DE SERVICE ─────────────────────────────────────────────────────
async function getServiceEmployees(serviceId) {
  try {
    const snap = await getDoc(doc(db, "services", serviceId));
    return snap.exists() ? (snap.data().employees || []) : [];
  } catch(e) { console.warn("getServiceEmployees:", e.message); return []; }
}
async function saveServiceEmployees(serviceId, employees) {
  await updateDoc(doc(db, "services", serviceId), { employees });
}

// ─── PDF ─────────────────────────────────────────────────────────────────
function printPDF(orders, filterDate) {
  const date  = filterDate || "";
  const list  = date ? orders.filter(o => o.date === date) : [...orders];
  const active = list.filter(o => o.status !== "cancelled");
  const offerts = active.filter(o => !o.is_paid);
  const especes = active.filter(o => o.is_paid);
  const premium = active.filter(o => o.is_premium);
  const dateLabel = date || "Toutes les dates";
  const fmtXOF = v => new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(v);
  const totalEsp = especes.reduce((s,o)=>s+(o.price||0),0);

  const premBadge = o => o.is_premium
    ? `<span style="background:linear-gradient(135deg,#c8920a,#e8a820);color:#000;padding:2px 7px;border-radius:10px;font-size:9px;font-weight:900;letter-spacing:.5px">✦ PREMIUM</span>`
    : "";
  const statusBadge = o => {
    if(o.status==="paid")      return `<span style="background:#059669;color:#fff;padding:2px 6px;border-radius:10px;font-size:9px">Encaissé</span>`;
    if(o.status==="delivered") return `<span style="background:#d4a017;color:#000;padding:2px 6px;border-radius:10px;font-size:9px">Livré</span>`;
    return `<span style="background:#6b7280;color:#fff;padding:2px 6px;border-radius:10px;font-size:9px">En attente</span>`;
  };
  const rows = arr => arr.map((o,i) => `
    <tr style="background:${o.is_premium?"#fdf9f0":i%2===0?"#fff":"#f9f9f9"}">
      <td style="text-align:center;font-weight:700;color:#888">${i+1}</td>
      <td>${o.time||"—"}</td>
      <td><strong>${o.client_name||"—"}</strong><br/><span style="font-size:10px;color:#888">${o.phone||""}</span></td>
      <td>${o.service_name||"—"}<br/>${o.member_code?`<span style="font-size:10px;color:#666">🪪 ${o.member_code}</span>`:""}</td>
      <td><strong>${o.dish||"—"}</strong>${o.protein?`<br/><span style="font-size:10px;color:#555">${o.protein}</span>`:""}${o.side?`<br/><span style="font-size:10px;color:#555">${o.side}</span>`:""}</td>
      <td><strong>${o.delivery_location||"—"}</strong></td>
      <td>${o.price !== null && o.price !== undefined ?(o.is_premium?`<strong style="color:#c8920a">${fmtXOF(o.price)}</strong>`:(o.is_paid?`<strong style="color:#b45309">${fmtXOF(o.price)}</strong>`:`<span style="color:#059669">Offert</span>`)):"—"}</td>
      <td>${premBadge(o)}&nbsp;${statusBadge(o)}</td>
    </tr>`).join("");

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
  <title>${RESTO_NAME} — Commandes ${dateLabel}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;900&display=swap');
    *{box-sizing:border-box}
    body{font-family:'Inter',sans-serif;margin:0;padding:28px;color:#1a1a1a;background:#fff}
    .header{display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #d4a017;padding-bottom:16px;margin-bottom:20px}
    .logo-area h1{font-size:28px;font-weight:900;color:#d4a017;letter-spacing:3px;margin:0 0 3px}
    .logo-area p{font-size:12px;color:#888;margin:0}
    .meta{text-align:right;font-size:12px;color:#888}
    .stats{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin-bottom:20px}
    .stat{padding:10px;border-radius:10px;text-align:center}
    .stat .n{font-size:22px;font-weight:900}
    .stat .l{font-size:9px;text-transform:uppercase;letter-spacing:1px;color:#888;margin-top:2px}
    .section-title{font-size:12px;font-weight:700;margin:16px 0 8px;padding:6px 12px;border-radius:6px;text-transform:uppercase;letter-spacing:1px}
    table{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:12px}
    th{background:#1a1410;color:#f5e6c8;padding:7px 10px;text-align:left;font-size:9px;letter-spacing:.8px;text-transform:uppercase}
    td{padding:6px 10px;border-bottom:1px solid #eee;vertical-align:top}
    .footer{text-align:center;margin-top:24px;font-size:10px;color:#bbb;border-top:1px solid #eee;padding-top:10px}
  </style></head><body>
  <div class="header">
    <div class="logo-area">
      <h1>${RESTO_NAME}</h1>
      <p>Récapitulatif des commandes · ${dateLabel} · Imprimé le ${todayStr()} à ${nowStr()}</p>
    </div>
    <div class="meta">
      <div style="font-size:11px;color:#888">
        ${premium.length>0?`<span style="background:linear-gradient(135deg,#c8920a,#e8a820);color:#000;padding:3px 10px;border-radius:20px;font-weight:900;font-size:10px">✦ ${premium.length} PREMIUM</span>`:""} 
      </div>
    </div>
  </div>
  <div class="stats">
    <div class="stat" style="background:#f5f5f5;border:1px solid #e5e5e5"><div class="n">${active.length}</div><div class="l">Total</div></div>
    <div class="stat" style="background:#d1fae5;border:1px solid #059669"><div class="n" style="color:#065f46">${offerts.length}</div><div class="l">Offerts</div></div>
    <div class="stat" style="background:#fef3c7;border:1px solid #d97706"><div class="n" style="color:#92400e">${especes.length}</div><div class="l">Espèces</div></div>
    <div class="stat" style="background:#fdf9f0;border:1px solid #c8920a"><div class="n" style="color:#c8920a">${premium.length}</div><div class="l">Premium</div></div>
    ${totalEsp>0?`<div class="stat" style="background:#fef9ec;border:1px solid #d4a017"><div class="n" style="font-size:14px;color:#d4a017">${fmtXOF(totalEsp)}</div><div class="l">Recettes</div></div>`:"<div></div>"}
  </div>
  ${offerts.length>0?`<div class="section-title" style="background:#d1fae5;color:#065f46;border-left:4px solid #059669">🎁 Repas offerts par services (${offerts.length})</div>
  <table><thead><tr><th>#</th><th>Heure</th><th>Client</th><th>Service / Matricule</th><th>Commande</th><th>Lieu livraison</th><th>Montant</th><th>Statut</th></tr></thead>
  <tbody>${rows(offerts)}</tbody></table>`:""}
  ${especes.length>0?`<div class="section-title" style="background:#fef3c7;color:#92400e;border-left:4px solid #d97706">💵 Paiements espèces (${especes.length})</div>
  <table><thead><tr><th>#</th><th>Heure</th><th>Client</th><th>Service / Matricule</th><th>Commande</th><th>Lieu livraison</th><th>Montant</th><th>Statut</th></tr></thead>
  <tbody>${rows(especes)}</tbody></table>`:""}
  <div class="footer">${RESTO_NAME} · Document généré automatiquement · ${dateLabel}</div>
  </body></html>`;

  const w = window.open("","_blank");
  if (!w) { alert("Autorisez les popups pour imprimer."); return; }
  w.document.write(html); w.document.close(); w.focus();
  setTimeout(()=>w.print(), 600);
}

// ─── IMPRESSION ÉTIQUETTES (15-20 par page A4) ────────────────────────────
function printEtiquettes(orders, filterDate, premiumOnly=false) {
  const date = filterDate || "";
  let list = (date ? orders.filter(o => o.date === date) : [...orders])
    .filter(o => o.status !== "cancelled");
  if (premiumOnly) list = list.filter(o => o.is_premium);

  const PROVS = [
    "Un ventre plein, c'est une âme heureuse ! 🍽️",
    "La meilleure table ? Celle de Chez Aliefê ! 😄",
    "Cuisiné avec amour, livré avec le sourire. 💛",
    "Un bon plat, ça ne se discute pas, ça se savoure ! 🤤",
    "Celui qui mange bien travaille deux fois mieux. 💪",
    "Commandez tôt, mangez chaud ! ⏰",
    "Ce plat a été préparé avec passion... et du piment. 🌶️",
    "Attention : peut provoquer des sourires involontaires. 😁",
    "Mange bien, ris fort, vis longtemps ! 🎉",
    "La faim est le meilleur des assaisonnements. 🧂",
    "Du goût, du caractère, et une livraison qui déchire ! 🚀",
    "Un repas Chez Aliefê par jour, c'est le bonheur assuré ! ☀️",
  ];
  const getProv = (i) => PROVS[i % PROVS.length];

  // ── STYLE UNIFIÉ : toutes les étiquettes au format carré premium ──
  // Service = bordure verte (offert) | Cash = bordure orange | Premium = bordure dorée
  const getBorderColor = (o) => {
    if (o.is_premium) return "#c8920a";
    if (!o.is_paid)   return "#2d6a4f"; // service offert
    return "#b45309";                    // cash
  };
  const getHeaderBg = (o) => {
    if (o.is_premium) return "linear-gradient(135deg,#c8920a,#e8a820)";
    if (!o.is_paid)   return "linear-gradient(135deg,#1a3a2a,#2d6a4f)";
    return "linear-gradient(135deg,#7c3a0a,#b45309)";
  };
  const getHeaderColor = (o) => o.is_premium ? "#0a0600" : "#ffffff";
  const getHeaderBadge = (o) => {
    if (o.is_premium) return "✦ PREMIUM";
    if (!o.is_paid)   return "🏢 SERVICE";
    return "💵 CASH";
  };

  const etiquettes = list.map((o, i) => `
    <div class="etiq" style="border:2px solid ${getBorderColor(o)};background:${o.is_premium?"linear-gradient(135deg,#fffbf0,#fff8e8)":"#ffffff"}">
      <div class="etiq-header" style="background:${getHeaderBg(o)};color:${getHeaderColor(o)}">
        <span class="badge">${getHeaderBadge(o)}</span>
        <span class="num">#${String(i + 1).padStart(2, "0")}</span>
        <span class="htime">${o.time || "—"}</span>
      </div>
      <div class="etiq-body">
        <div class="dish">${o.dish || "—"}${o.protein ? `<span class="variant"> · ${o.protein}</span>` : ""}${o.side ? `<span class="variant"> · ${o.side}</span>` : ""}</div>
        <div class="client-row">
          <span class="cname">${o.client_name || "—"}</span>
          ${o.phone ? `<span class="cphone">${o.phone}</span>` : ""}
        </div>
        <div class="loc">📍 ${o.delivery_location || "—"}</div>
        ${o.service_name && o.service_name !== "Pas de service" ? `<div class="svc">🏢 ${o.service_name}</div>` : ""}
        ${o.member_code ? `<div class="mat">🪪 ${o.member_code}</div>` : ""}
        ${(o.is_premium || o.is_paid) && o.price > 0 ? `<div class="price" style="color:${o.is_premium?"#c8920a":"#b45309"};font-size:11px;font-weight:900;margin-top:2px">${o.is_premium?"✦":"💵"} ${new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(o.price)}</div>` : ""}
        <div class="prov">${getProv(i)}</div>
      </div>
    </div>`).join("");

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
  <title>Étiquettes — ${RESTO_NAME}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,600;0,700;0,900;1,400&display=swap');
    @page{size:A4 portrait;margin:6mm}
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:'Inter',sans-serif;background:#f3f4f6;width:198mm}
    .grid{
      display:grid;
      grid-template-columns:repeat(3,1fr);
      gap:4mm;
      padding:0;
    }
    /* ── Étiquette carré unifié ── */
    .etiq{
      border-radius:10px;
      overflow:hidden;
      page-break-inside:avoid;
      break-inside:avoid;
      display:flex;
      flex-direction:column;
      box-shadow:0 1px 4px rgba(0,0,0,.08);
    }
    .etiq-header{
      display:flex;
      align-items:center;
      gap:4px;
      padding:5px 8px;
      flex-shrink:0;
    }
    .badge{
      font-size:8px;font-weight:900;letter-spacing:.8px;
      text-transform:uppercase;flex:1;
    }
    .num{font-size:9px;font-weight:900;opacity:.75}
    .htime{font-size:9px;font-weight:600;opacity:.85}
    .etiq-body{
      padding:6px 9px 7px;
      display:flex;flex-direction:column;gap:2px;
    }
    .dish{
      font-size:13px;font-weight:900;color:#111;
      line-height:1.2;
    }
    .variant{font-size:9.5px;font-weight:500;color:#6b7280}
    .client-row{display:flex;justify-content:space-between;align-items:baseline;gap:4px;margin-top:1px}
    .cname{font-size:11.5px;font-weight:700;color:#1a1a1a}
    .cphone{font-size:9px;color:#9ca3af;white-space:nowrap}
    .loc{font-size:9.5px;color:#4b5563;font-weight:600;line-height:1.2}
    .svc{font-size:8.5px;color:#2d6a4f;font-weight:700}
    .mat{font-size:8.5px;color:#c8920a;font-weight:700}
    .price{font-size:11px;font-weight:900;margin-top:3px}
    .prov{
      font-size:9px;color:#6b7280;font-style:italic;font-weight:600;
      border-top:1px dashed #e5e7eb;
      padding-top:4px;margin-top:5px;
      line-height:1.4;
    }
  </style></head><body>
  <div class="grid">${etiquettes}</div>
  </body></html>`;

  const w = window.open("", "_blank");
  if (!w) { alert("Autorisez les popups pour imprimer."); return; }
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 400);
}


// ─── PAGE GESTION COMMANDE (annulation / modification / historique) ──────────
function ManageOrderPage({ orders, onUpdateStatus, onBack, whatsappNumber }) {
  const [searchType, setSearchType]   = useState("matricule"); // "matricule" | "nom" | "telephone"
  const [searchVal, setSearchVal]     = useState("");
  const [searchDate, setSearchDate]   = useState(""); // vide = toutes dates
  const [results, setResults]         = useState([]);
  const [found, setFound]             = useState(null);
  const [notFound, setNotFound]       = useState(false);
  const [done, setDone]               = useState("");
  const [loading, setLoading]         = useState(false);

  const availDates = [...new Set(orders.map(o=>o.date).filter(Boolean))].sort().reverse();

  const search = () => {
    const val = searchVal.trim();
    if (!val) return;
    let matched = [];
    if (searchType === "matricule") {
      matched = orders.filter(o => {
        const code = (o.member_code||"").trim().toUpperCase();
        return code === val.toUpperCase() && (searchDate ? o.date === searchDate : true);
      });
    } else if (searchType === "nom") {
      matched = orders.filter(o => {
        const name = (o.client_name||"").toLowerCase();
        return name.includes(val.toLowerCase()) && (searchDate ? o.date === searchDate : true);
      });
    } else if (searchType === "telephone") {
      matched = orders.filter(o => {
        const phone = (o.phone||"").replace(/\D/g,"");
        return phone.includes(val.replace(/\D/g,"")) && (searchDate ? o.date === searchDate : true);
      });
    }
    setResults(matched);
    setFound(null);
    setNotFound(matched.length === 0);
    setDone("");
  };

  const selectOrder = (order) => { setFound(order); setDone(""); };

  const handleCancel = async () => {
    if (!found) return;
    setLoading(true);
    try {
      await onUpdateStatus(found.id, "cancelled");
      const msg = encodeURIComponent(
        `Bonjour ${RESTO_NAME} 👋\n\n` +
        `Je vous informe que j'annule ma commande du ${found.date}.\n\n` +
        `👤 ${found.client_name}\n` +
        (found.member_code ? `🪪 Matricule : ${found.member_code}\n` : `📞 ${found.phone||""}\n`) +
        `🍽️ ${found.dish}${found.protein?` · ${found.protein}`:""}${found.side?` · ${found.side}`:""}\n` +
        `📍 ${found.delivery_location||"—"}\n\n` +
        `Merci de prendre note de cette annulation. 🙏`
      );
      window.open(`https://wa.me/${whatsappNumber}?text=${msg}`, "_blank");
      setFound(null);
      setDone("cancelled");
    } catch(e) { alert("Erreur : " + e.message); }
    setLoading(false);
  };

  const handleModify = () => {
    if (!found) return;
    const msg = encodeURIComponent(
      `Bonjour ${RESTO_NAME} 👋\n\n` +
      `Je souhaite modifier ma commande du ${found.date}.\n\n` +
      `👤 ${found.client_name}\n` +
      (found.member_code ? `🪪 Matricule : ${found.member_code}\n` : `📞 ${found.phone||""}\n`) +
      `🍽️ ${found.dish}${found.protein?` · ${found.protein}`:""}${found.side?` · ${found.side}`:""}\n` +
      `📍 ${found.delivery_location||"—"}\n\n` +
      `Merci de me contacter pour modifier ma commande. 🙏`
    );
    window.open(`https://wa.me/${whatsappNumber}?text=${msg}`, "_blank");
    setDone("modify");
  };

  const sLabel = (o) => {
    if (o.status === "invoiced")  return { txt:"📋 Facturé",  bg:"#e0f2fe", col:"#0369a1" };
    if (o.status === "paid")      return { txt:"💵 Encaissé", bg:"#fef3c7", col:"#b45309" };
    if (o.status === "delivered") return { txt:"✅ Livré",    bg:"#d1fae5", col:"#065f46" };
    if (o.status === "cancelled") return { txt:"✕ Annulé",   bg:"#f1f5f9", col:"#94a3b8" };
    return { txt:"⏳ En attente", bg:"#fef9c3", col:"#a16207" };
  };

  return (
    <div className="min-h-screen pb-10" style={{background:"var(--bg)"}}>
      <header className="py-5 px-6 flex items-center gap-4" style={{borderBottom:"1px solid var(--border)"}}>
        <button onClick={onBack} className="text-xs" style={{color:"var(--muted)"}}>← Retour</button>
        <h2 className="font-black text-base" style={{color:"var(--cream)"}}>📋 Mes commandes</h2>
      </header>
      <div className="max-w-lg mx-auto px-4 pt-6 space-y-4">

        <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
          <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>
            🔍 Rechercher mes commandes
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              {id:"matricule",label:"🪪 Matricule"},
              {id:"nom",      label:"👤 Nom"},
              {id:"telephone",label:"📞 Téléphone"},
            ].map(t=>(
              <button key={t.id} onClick={()=>{setSearchType(t.id);setSearchVal("");setResults([]);setNotFound(false);setDone("");}}
                className="py-2 rounded-xl text-xs font-bold"
                style={{
                  background: searchType===t.id ? "var(--gold)" : "var(--soft)",
                  color: searchType===t.id ? "#fff" : "var(--muted)",
                  border:`1.5px solid ${searchType===t.id?"var(--gold)":"var(--border)"}`,
                }}>
                {t.label}
              </button>
            ))}
          </div>
          <input
            value={searchVal}
            onChange={e => setSearchVal(searchType==="matricule" ? e.target.value.replace(/\D/g,"") : e.target.value)}
            onKeyDown={e=>e.key==="Enter"&&search()}
            placeholder={
              searchType==="matricule" ? "Votre matricule (chiffres uniquement)" :
              searchType==="nom"       ? "Votre nom ou prénom" :
                                        "Votre numéro de téléphone"
            }
            inputMode={searchType==="matricule"||searchType==="telephone" ? "numeric" : "text"}
            className="w-full rounded-xl px-4 py-3 text-sm outline-none font-mono tracking-wider"
            style={{background:"var(--soft)",border:"1px solid var(--border)",color:"var(--cream)"}}/>
          <select value={searchDate} onChange={e=>setSearchDate(e.target.value)}
            className="w-full rounded-xl px-4 py-3 text-sm outline-none"
            style={{background:"var(--soft)",border:"1px solid var(--border)",color:"var(--cream)"}}>
            <option value="">📅 Toutes les dates</option>
            {availDates.map(d=>(<option key={d} value={d}>{relativeDateLabel(d)}</option>))}
          </select>
          <button onClick={search}
            className="w-full py-3 rounded-xl font-bold text-sm"
            style={{background:"var(--gold)",color:"#fff"}}>
            🔍 Rechercher
          </button>
        </div>

        {notFound && results.length === 0 && (
          <div className="rounded-xl px-4 py-3 text-center" style={{background:"#fff3e0",border:"1px solid var(--amber)"}}>
            <p className="text-sm font-semibold" style={{color:"var(--amber)"}}>
              Aucune commande trouvée{searchDate ? ` pour le ${searchDate}` : ""}.
            </p>
          </div>
        )}
        {done === "cancelled" && (
          <div className="rounded-xl px-4 py-4 text-center space-y-2" style={{background:"#fce4e4",border:"1px solid #ef4444"}}>
            <p className="text-3xl">😢☕💨</p>
            <p className="font-bold text-sm" style={{color:"#ef4444"}}>Commande annulée</p>
            <p className="text-xs" style={{color:"var(--muted)"}}>Le restaurant a été notifié par WhatsApp.</p>
          </div>
        )}
        {done === "modify" && (
          <div className="rounded-xl px-4 py-4 text-center space-y-1" style={{background:"#e8f5e9",border:"1px solid var(--accent)"}}>
            <p className="text-2xl">📩</p>
            <p className="font-bold text-sm" style={{color:"var(--accent)"}}>Message envoyé</p>
            <p className="text-xs" style={{color:"var(--muted)"}}>Le restaurant vous contactera pour modifier votre commande.</p>
          </div>
        )}

        {results.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <p className="text-xs font-semibold" style={{color:"var(--muted)"}}>
                {results.length} commande{results.length > 1 ? "s" : ""} trouvée{results.length > 1 ? "s" : ""}
              </p>
              <div className="flex gap-2">
                <span className="text-xs px-2 py-0.5 rounded-full font-bold" style={{background:"#d1fae5",color:"#065f46"}}>
                  ✅ {results.filter(o=>o.status==="delivered"||o.status==="invoiced").length} livrés
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full font-bold" style={{background:"#fef9c3",color:"#a16207"}}>
                  ⏳ {results.filter(o=>!o.status||o.status==="pending").length} en attente
                </span>
              </div>
            </div>
            {results.map(o => {
              const sl = sLabel(o);
              const isSelectable = done === "" && o.status !== "cancelled" && o.status !== "invoiced" && o.status !== "delivered" && o.status !== "paid";
              return (
                <div key={o.id} className="rounded-xl p-4 space-y-2"
                  style={{
                    background:"var(--card)",
                    border:`2px solid ${found?.id===o.id?"var(--gold)":o.status==="invoiced"?"#bae6fd":"var(--border)"}`,
                    opacity: o.status==="cancelled" ? 0.55 : 1,
                  }}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-sm" style={{color:"var(--cream)"}}>{o.client_name}</p>
                        {o.member_code && (
                          <span className="font-mono text-xs px-1.5 py-0.5 rounded" style={{background:"var(--soft)",color:"var(--gold)"}}>
                            🪪 {o.member_code}
                          </span>
                        )}
                        <span className="text-xs font-bold px-2 py-0.5 rounded-full"
                          style={{background:sl.bg,color:sl.col}}>
                          {sl.txt}
                        </span>
                      </div>
                      <p className="text-sm font-semibold mt-1" style={{color:"var(--gold)"}}>
                        🍽️ {o.dish}{o.protein?` · ${o.protein}`:""}{o.side?` · ${o.side}`:""}
                      </p>
                      <p className="text-xs mt-0.5" style={{color:"var(--accent)"}}>📍 {o.delivery_location||"—"}</p>
                      <div className="flex items-center gap-3 flex-wrap mt-0.5">
                        <p className="text-xs" style={{color:"var(--muted)"}}>
                          📅 {relativeDateLabel(o.date)}
                          {o.delivery_time
                            ? <span className="ml-1 font-bold" style={{color:"var(--accent)"}}>· 🕐 Livraison {o.delivery_time}</span>
                            : <span> à {o.time}</span>
                          }
                        </p>
                        {o.service_name && o.service_name !== "Pas de service" && (
                          <p className="text-xs font-semibold" style={{color:"var(--muted)"}}>🏢 {o.service_name}</p>
                        )}
                        {o.is_paid && !o.service_id && o.price > 0 && (
                          <p className="text-xs font-bold" style={{color:"var(--amber)"}}>💵 {formatPrice(o.price)}</p>
                        )}
                      </div>
                    </div>
                    {isSelectable && (
                      <button onClick={()=>selectOrder(o)}
                        className="text-xs px-3 py-1.5 rounded-xl font-bold flex-shrink-0"
                        style={{background:found?.id===o.id?"var(--gold)":"var(--soft)",color:found?.id===o.id?"#fff":"var(--cream)"}}>
                        {found?.id===o.id?"✓ Sélectionnée":"Sélectionner"}
                      </button>
                    )}
                  </div>
                  {found?.id === o.id && isSelectable && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button onClick={handleModify}
                        className="py-2.5 rounded-xl font-bold text-sm"
                        style={{background:"#e8f5e9",border:"1px solid var(--accent)",color:"var(--accent)"}}>
                        ✏️ Modifier
                      </button>
                      <button onClick={handleCancel} disabled={loading}
                        className="py-2.5 rounded-xl font-bold text-sm disabled:opacity-50"
                        style={{background:"#fce4e4",border:"1px solid #ef4444",color:"#ef4444"}}>
                        {loading ? "…" : "✕ Annuler"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <p className="text-xs text-center" style={{color:"var(--muted)"}}>
              Sélectionnez une commande active pour la modifier ou l'annuler.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
// ─── MODAL COMMANDE CLIENT ────────────────────────────────────────────────
function OrderModal({
  menu, onClose,
  protein, setProtein, side, setSide,
  services, orders, dayOffset, onSubmit,
}) {
  const orderDate = offsetDateStr(dayOffset ?? 0);
  const [step, setStep]                 = useState(1);
  const [name, setName]                 = useState("");
  const [phone, setPhone]               = useState("");
  const [matricule, setMatricule]       = useState("");
  // Service via code
  const [serviceCode, setServiceCode]   = useState("");
  const [codeError, setCodeError]       = useState("");
  const [resolvedSvc, setResolvedSvc]   = useState(null); // service trouvé via code
  // Livraison (mode sans service)
  const [selectedLocation, setSelectedLocation] = useState("");
  const [manualLoc, setManualLoc]       = useState("");
  const [savedLocs]                     = useState(getSavedLocations);
  const [gpsLoading, setGpsLoading]     = useState(false);
  const [gpsError, setGpsError]         = useState("");
  const [error, setError]               = useState("");

  const hasTwoPrices = menu && menu.price2 > 0 && menu.price2 !== menu.price;
  const [selectedPrice, setSelectedPrice] = useState(menu?.price || 0);

  if (!menu) return null;

  // ── Résolution du code service ──────────────────────────────────────────
  const handleCodeBlur = () => {
    const code = serviceCode.trim().toUpperCase();
    if (!code) { setResolvedSvc(null); setCodeError(""); return; }
    const found = services.find(s => (s.code||"").toUpperCase() === code);
    if (found) {
      setResolvedSvc(found);
      setCodeError("");
      // Auto-sélection lieu si 1 seul lieu
      const locs = found.locations?.length > 0 ? found.locations : found.address ? [found.address] : [];
      if (locs.length === 1) setSelectedLocation(locs[0]);
      else setSelectedLocation("");
    } else {
      setResolvedSvc(null);
      setCodeError("❌ Code invalide — vérifiez auprès de votre service.");
    }
  };

  // ── Capture GPS ─────────────────────────────────────────────────────────
  const captureGPS = () => {
    if (!navigator.geolocation) { setGpsError("GPS non disponible sur cet appareil."); return; }
    setGpsLoading(true); setGpsError("");
    navigator.geolocation.getCurrentPosition(
      pos => {
        const loc = `GPS: ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
        setManualLoc(loc);
        setSelectedLocation(loc);
        setGpsLoading(false);
      },
      err => {
        setGpsError("Impossible d'obtenir la position. Vérifiez les permissions.");
        setGpsLoading(false);
      },
      { timeout: 10000 }
    );
  };

  // ── Étape 1 → 2 ─────────────────────────────────────────────────────────
  const goToStep2 = () => {
    if (menu.proteins?.length > 0 && !protein) return setError("Veuillez choisir la protéine.");
    if (menu.hasSides && menu.sides?.length > 0 && !side) return setError("Veuillez choisir l'accompagnement.");
    setError(""); setStep(2);
  };

  // ── Soumission ──────────────────────────────────────────────────────────
  const handleSubmit = async () => {
    setError("");
    if (!name.trim())  return setError("⚠️ Le nom et prénom est obligatoire.");
    if (!phone.trim()) return setError("⚠️ Le numéro de téléphone est obligatoire.");

    if (resolvedSvc) {
      // Mode service via code
      const svc = resolvedSvc;
      const svcLocs = svc.locations?.length > 0 ? svc.locations : svc.address ? [svc.address] : [];
      if (svcLocs.length > 0 && !selectedLocation) return setError("⚠️ Veuillez sélectionner votre lieu de livraison.");

      const requireMat = svc.requireMatricule !== false;
      if (requireMat && !matricule.trim()) return setError("⚠️ Le matricule est obligatoire pour ce service.");
      if (requireMat && !/^\d+$/.test(matricule.trim())) return setError("❌ Le matricule doit contenir uniquement des chiffres.");

      // Validation matricule contre liste employés
      if (requireMat && svc.employees?.length > 0) {
        const mat = matricule.trim();
        const found = svc.employees.find(e => (e.matricule||"").trim() === mat);
        if (!found) return setError(`❌ Matricule ${mat} non reconnu dans ce service. Contactez votre responsable.`);
      }

      // Anti-doublon
      const mat = matricule.trim();
      if (mat) {
        const dup = orders.find(o => (o.member_code||"").trim()===mat && o.date===orderDate && o.status!=="cancelled");
        if (dup) return setError(`❌ Matricule ${mat} : commande déjà enregistrée pour le ${orderDate}.`);
      }

      await onSubmit({
        name: name.trim(), phone: phone.trim(), matricule: mat,
        mode: "service", svc,
        location: selectedLocation || svcLocs[0] || "",
        isPaid: (svc.paymentMode||"offert")==="cash",
        selectedPrice: selectedPrice || menu.price,
        orderDate,
      });
    } else {
      // Mode sans service
      const loc = selectedLocation || manualLoc.trim();
      if (!loc) return setError("⚠️ Veuillez indiquer votre lieu de livraison.");
      saveLocation(loc);

      const prices = [];
      if (menu.price > 0) prices.push(menu.price);
      if (menu.price2 > 0 && menu.price2 !== menu.price) prices.push(menu.price2);
      if (prices.length > 1 && !selectedPrice) return setError("Veuillez choisir votre tarif.");

      await onSubmit({ name: name.trim(), phone: phone.trim(), mode: "cash", location: loc, selectedPrice: selectedPrice || menu.price });
    }
  };

  const inputSty = {background:"var(--soft)",border:"1px solid var(--border)",color:"var(--cream)"};
  const inputCls = "w-full rounded-xl px-4 py-3 text-sm outline-none";

  const svcLocs = resolvedSvc
    ? (resolvedSvc.locations?.length > 0 ? resolvedSvc.locations : resolvedSvc.address ? [resolvedSvc.address] : [])
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center"
      style={{background:"rgba(0,0,0,.5)"}} onClick={onClose}>
      <div className="w-full max-w-lg rounded-t-3xl overflow-y-auto"
        style={{background:"var(--card)",maxHeight:"92vh",boxShadow:"0 -4px 24px rgba(0,0,0,.15)"}}
        onClick={e=>e.stopPropagation()}>
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full" style={{background:"var(--border)"}}/>
        </div>

        <div className="px-5 pb-8 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-black text-lg" style={{color:"var(--gold)",fontFamily:"var(--font-display)"}}>{menu.label}</p>
              <p className="text-xs" style={{color:"var(--muted)"}}>Étape {step} sur 2</p>
            </div>
            <button onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center text-lg font-bold"
              style={{background:"var(--soft)",color:"var(--muted)"}}>✕</button>
          </div>

          {/* ── ÉTAPE 1 : Personnalisation ── */}
          {step === 1 && (
            <div className="space-y-4">
              {menu.proteins?.length > 0 && (
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider mb-2 block" style={{color:"var(--gold)"}}>🥩 Protéine *</label>
                  <div className="flex flex-wrap gap-2">
                    {menu.proteins.map(p=>(
                      <button key={p} onClick={()=>{setProtein(p);setError("");}}
                        className="px-4 py-2 rounded-xl text-sm font-semibold"
                        style={{background:protein===p?"var(--gold)":"var(--soft)",color:protein===p?"#fff":"var(--cream)",border:`2px solid ${protein===p?"var(--gold)":"var(--border)"}`}}>
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {menu.hasSides && menu.sides?.length > 0 && (
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider mb-2 block" style={{color:"var(--accent)"}}>🍚 Accompagnement *</label>
                  <div className="flex flex-wrap gap-2">
                    {menu.sides.map(s=>(
                      <button key={s} onClick={()=>{setSide(s);setError("");}}
                        className="px-4 py-2 rounded-xl text-sm font-semibold"
                        style={{background:side===s?"var(--accent)":"var(--soft)",color:side===s?"#fff":"var(--cream)",border:`2px solid ${side===s?"var(--accent)":"var(--border)"}`}}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {error && <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">{error}</p>}
              <button onClick={goToStep2} className="w-full py-4 rounded-xl font-black text-base" style={{background:"var(--gold)",color:"#fff"}}>Suivant →</button>
            </div>
          )}

          {/* ── ÉTAPE 2 : Infos commande ── */}
          {step === 2 && (
            <div className="space-y-4">
              {/* Rappel plat */}
              <div className="rounded-xl px-4 py-3 flex items-center gap-3" style={{background:"var(--soft)",border:"1px solid var(--border)"}}>
                <span className="text-xl">🍽️</span>
                <div className="flex-1">
                  <p className="font-bold text-sm" style={{color:"var(--cream)"}}>{menu.label}</p>
                  <p className="text-xs" style={{color:"var(--muted)"}}>{protein}{side?` · ${side}`:""}</p>
                </div>
                <button onClick={()=>{setStep(1);setError("");}} className="text-xs px-2 py-1 rounded-lg" style={{background:"var(--border)",color:"var(--muted)"}}>Modifier</button>
              </div>

              {/* Nom + Téléphone */}
              <input value={name} onChange={e=>setName(e.target.value.slice(0,80))} placeholder="Nom et Prénom *" className={inputCls} style={inputSty}/>
              <input value={phone} onChange={e=>setPhone(e.target.value.slice(0,20))} placeholder="Téléphone *" type="tel" className={inputCls} style={inputSty}/>

              {/* ── Code service (optionnel) ── */}
              <div>
                <label className="text-xs font-bold uppercase tracking-wider mb-1 block" style={{color:"var(--gold)"}}>
                  🏢 Code de service <span className="font-normal normal-case" style={{color:"var(--muted)"}}>(optionnel)</span>
                </label>
                <div className="flex gap-2">
                  <input value={serviceCode}
                    onChange={e=>{ setServiceCode(e.target.value.toUpperCase()); setCodeError(""); setResolvedSvc(null); }}
                    onBlur={handleCodeBlur}
                    placeholder="Ex: ABCD-1234"
                    maxLength={9}
                    className="flex-1 rounded-xl px-4 py-3 text-sm outline-none font-mono tracking-widest uppercase"
                    style={inputSty}/>
                  <button onClick={handleCodeBlur} className="px-4 py-3 rounded-xl font-bold text-sm flex-shrink-0" style={{background:"var(--gold)",color:"#fff"}}>OK</button>
                </div>
                {codeError && <p className="text-xs mt-1.5 px-2" style={{color:"#ef4444"}}>{codeError}</p>}
                {resolvedSvc && (
                  <div className="mt-2 rounded-xl px-4 py-3" style={{background:"#e8f5e9",border:"1px solid var(--accent)"}}>
                    <p className="font-black text-sm" style={{color:"var(--accent)"}}>✅ {resolvedSvc.name}</p>
                    <p className="text-xs mt-0.5" style={{color:"#065f46"}}>
                      {(resolvedSvc.paymentMode||"offert")==="cash" ? "💵 Paiement à la livraison" : "🎁 Repas pris en charge"}
                    </p>
                  </div>
                )}
              </div>

              {/* ── Si service trouvé ── */}
              {resolvedSvc && (
                <div className="space-y-3">
                  {resolvedSvc.requireMatricule !== false && (
                    <div>
                      <label className="text-xs font-bold mb-1 block" style={{color:"var(--muted)"}}>🪪 Matricule *</label>
                      <input value={matricule} onChange={e=>setMatricule(e.target.value.replace(/\D/g,"").slice(0,20))}
                        placeholder="Ex: 1073" inputMode="numeric"
                        className={`${inputCls} font-mono tracking-wider`} style={inputSty}/>
                    </div>
                  )}
                  {svcLocs.length > 0 ? (
                    <div>
                      <label className="text-xs font-bold mb-2 block" style={{color:"var(--muted)"}}>📍 Lieu de livraison *</label>
                      <div className="space-y-2">
                        {svcLocs.map((loc,i)=>(
                          <button key={i} onClick={()=>{setSelectedLocation(loc);setError("");}}
                            className="w-full rounded-xl px-4 py-3 text-left"
                            style={{background:selectedLocation===loc?"#e8f5e9":"var(--soft)",border:`2px solid ${selectedLocation===loc?"var(--accent)":"var(--border)"}`}}>
                            <p className="text-sm font-semibold" style={{color:selectedLocation===loc?"var(--accent)":"var(--cream)"}}>📍 {loc}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="text-xs font-bold mb-1 block" style={{color:"var(--muted)"}}>📍 Lieu de livraison</label>
                      <input value={selectedLocation} onChange={e=>setSelectedLocation(e.target.value.slice(0,120))}
                        placeholder="Précisez votre lieu" className={inputCls} style={inputSty}/>
                    </div>
                  )}
                </div>
              )}

              {/* ── Si pas de code service ── */}
              {!resolvedSvc && (
                <div className="space-y-3">
                  {/* Tarif */}
                  {(()=>{
                    const prices = [];
                    if (menu.price>0) prices.push(menu.price);
                    if (menu.price2>0 && menu.price2!==menu.price) prices.push(menu.price2);
                    if (menu.price3>0 && !prices.includes(menu.price3)) prices.push(menu.price3);
                    if (menu.price4>0 && !prices.includes(menu.price4)) prices.push(menu.price4);
                    if (prices.length===0) return null;
                    if (prices.length===1) return (
                      <div className="rounded-xl px-4 py-3 flex items-center justify-between" style={{background:"#fff3e0",border:"1px solid var(--amber)"}}>
                        <p className="text-sm font-bold" style={{color:"var(--amber)"}}>💵 Tarif</p>
                        <p className="text-xl font-black" style={{color:"#b45309"}}>{formatPrice(prices[0])}</p>
                      </div>
                    );
                    return (
                      <div>
                        <label className="text-xs font-bold uppercase tracking-wider mb-2 block" style={{color:"var(--amber)"}}>💵 Tarif *</label>
                        <div className="grid gap-3" style={{gridTemplateColumns:`repeat(${Math.min(prices.length,3)},1fr)`}}>
                          {prices.map((p,i)=>(
                            <button key={p} onClick={()=>setSelectedPrice(p)}
                              className="py-4 rounded-xl font-black text-base"
                              style={{background:selectedPrice===p?"var(--amber)":"var(--soft)",color:selectedPrice===p?"#fff":"var(--cream)",border:`2px solid ${selectedPrice===p?"var(--amber)":"var(--border)"}`}}>
                              <p className="text-xl font-black">{formatPrice(p)}</p>
                              <p className="text-xs opacity-70 mt-0.5">{i===0?"Standard":i===1?"Généreux":`Option ${i+1}`}</p>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Lieu de livraison */}
                  <div>
                    <label className="text-xs font-bold mb-2 block" style={{color:"var(--muted)"}}>📍 Lieu de livraison *</label>
                    {/* Lieux sauvegardés */}
                    {savedLocs.length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-2">
                        {savedLocs.map((loc,i)=>(
                          <button key={i} onClick={()=>{setSelectedLocation(loc);setManualLoc(loc);}}
                            className="text-xs px-3 py-1.5 rounded-xl font-semibold"
                            style={{background:selectedLocation===loc?"var(--gold)":"var(--soft)",color:selectedLocation===loc?"#fff":"var(--cream)",border:`1.5px solid ${selectedLocation===loc?"var(--gold)":"var(--border)"}`}}>
                            📍 {loc.length>30?loc.slice(0,30)+"…":loc}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input value={manualLoc}
                        onChange={e=>{setManualLoc(e.target.value.slice(0,120));setSelectedLocation(e.target.value.slice(0,120));}}
                        placeholder="Ex: Plateau, Bât. A, Bureau 3"
                        className="flex-1 rounded-xl px-4 py-3 text-sm outline-none" style={inputSty}/>
                      <button onClick={captureGPS} disabled={gpsLoading}
                        className="px-3 py-3 rounded-xl font-bold text-sm flex-shrink-0 disabled:opacity-50"
                        style={{background:"var(--soft)",color:"var(--cream)",border:"1px solid var(--border)"}}
                        title="Capturer ma position GPS">
                        {gpsLoading ? "📡" : "🗺️"}
                      </button>
                    </div>
                    {gpsError && <p className="text-xs mt-1 px-2" style={{color:"#ef4444"}}>{gpsError}</p>}
                    {!gpsError && <p className="text-xs mt-1 px-2" style={{color:"var(--muted)"}}>🗺️ Cliquez sur la carte pour capturer votre position GPS</p>}
                  </div>
                </div>
              )}

              {error && <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">{error}</p>}

              <button onClick={handleSubmit} className="w-full py-4 rounded-xl font-black text-base" style={{background:"var(--gold)",color:"#fff"}}>
                ✅ Valider ma commande
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════════
// PAGE CLIENT
// ═══════════════════════════════════════════════════════════════════════════
function ClientPage({ menuLib, dayAssign, services, orders, horaires, appConfig, onOrder, onUpdateStatus, onSecretAdmin }) {
  const [dayOffset, setDayOffset] = useState(0); // 0=aujourd'hui, 1=demain, 2=après-demain
  // eslint-disable-next-line no-unused-vars
  const day = dayOffset >= 0 ? offsetDay(dayOffset) : -1;
  const [orderingMenu, setOrderingMenu] = useState(null); // menu sélectionné pour commander

  const [protein, setProtein]   = useState("");
  const [side, setSide]         = useState("");
  const [submitted, setSubmitted] = useState(null);
  const [tapCount, setTapCount] = useState(0);
  const tapRef = useRef(null);
  const [managingOrder, setManagingOrder] = useState(false); // page annulation/modif




  const [showSecretMenu, setShowSecretMenu] = useState(false);
  const handleLogoTap = () => {
    const n=tapCount+1; setTapCount(n);
    if (tapRef.current) clearTimeout(tapRef.current);
    if (n>=5) { setTapCount(0); setShowSecretMenu(true); }
    else tapRef.current = setTimeout(()=>setTapCount(0), 1500);
  };

  // Vérifie le code service
  // Handler appelé par OrderModal quand le client valide
  const handleOrder = async (formData) => {
    const activeMenu = orderingMenu;
    if (!activeMenu) return;
    const orderDate = offsetDateStr(dayOffset);
    const orderDay  = offsetDayName(dayOffset);

    if (formData.mode === "cash") {
      const chosenPrice = formData.selectedPrice || activeMenu.price || 0;
      await onOrder({
        date:orderDate, time:nowStr(),
        client_name:formData.name, phone:formData.phone,
        service_id:"", service_name:"Pas de service",
        member_code:"",
        menu_id:activeMenu.id, dish:activeMenu.label||"",
        protein, side:side||"",
        is_paid:true,
        price: chosenPrice,
        delivery_location:formData.location,
        menu_day:orderDay, status:"pending",
      });
      setSubmitted({clientName:formData.name, dish:activeMenu.label||"", protein, side, isPaid:true, location:formData.location, price:chosenPrice});
    } else {
      const svc = formData.svc;
      const mat = (formData.matricule||"").trim();

      // Vérification anti-doublon : 1 commande par matricule par DATE DE LIVRAISON
      if (mat) {
        const alreadyOrdered = orders.filter(o => {
          const code = (o.member_code||"").trim();
          return code === mat && o.date === orderDate && o.status !== "cancelled";
        });
        if (alreadyOrdered.length >= 1) {
          alert(`❌ Matricule ${mat} : une commande existe déjà pour le ${orderDate}.
Choisissez un autre jour ou annulez votre commande existante.`);
          return;
        }
      }

      await onOrder({
        date:orderDate, time:nowStr(),
        client_name:formData.name, phone:formData.phone,
        service_id:svc?.id||"", service_name:svc?.name||"",
        member_code:formData.matricule||"", member_title:"",
        menu_id:activeMenu.id, dish:activeMenu.label||"",
        protein, side:side||"",
        is_paid: formData.isPaid === true,
        price: formData.isPaid ? (formData.selectedPrice || activeMenu.price || 0) : 0,
        delivery_location:formData.location||"",
        delivery_time:formData.svc?.deliveryTime||"",
        menu_day:orderDay, status:"pending",
      });
      setSubmitted({
        clientName:formData.name, dish:activeMenu.label||"",
        protein, side, isPaid:formData.isPaid||false,
        price: formData.isPaid ? (formData.selectedPrice || activeMenu.price || 0) : 0,
        location:formData.location||"",
        serviceName: formData.svc?.name||"",
        matricule: formData.matricule||"",
        deliveryTime: formData.svc?.deliveryTime||"",
        quotaInfo:formData.quotaInfo,
      });
    }
    setOrderingMenu(null);
  };

  if (submitted) {
    const orderDay = offsetDayName(dayOffset);
    const orderDate = offsetDateStr(dayOffset);
    // ☕ Café offert à tous les clients service (pas cash)
    const hasCoffee = !submitted.isPaid; // service = offert = café gagné
    const waMsg = encodeURIComponent(
      `Bonjour ${RESTO_NAME} 👋\n` +
      `Je vous informe que j'ai passé une commande sur votre plateforme.\n\n` +
      `Detail de commande :\n` +
      `👤 ${submitted.clientName}\n` +
      `📅 ${orderDay} ${orderDate} à ${nowStr()}\n` +
      `🍽️ ${submitted.dish}${submitted.protein ? ` · ${submitted.protein}` : ""}${submitted.side ? ` · ${submitted.side}` : ""}\n` +
      (submitted.serviceName ? `🏢 Service : ${submitted.serviceName}\n` : "") +
      (submitted.matricule ? `🪪 Matricule : ${submitted.matricule}\n` : "") +
      (submitted.location ? `📍 Livraison : ${submitted.location}\n` : "") +
      (submitted.isPaid ? `💵 Paiement en espèces : ${formatPrice(submitted.price)}\n` : `🎁 Repas pris en charge par le service\n`)
    );
    const waUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${waMsg}`;
    return (
      <div className="min-h-screen flex items-center justify-center p-6" style={{background:"var(--bg)"}}>
        <div className="text-center max-w-sm w-full">
          <div className="text-6xl mb-4">🎉</div>
          <h2 className="text-2xl font-black mb-2" style={{color:"var(--gold)",fontFamily:"var(--font-display)"}}>
            Commande enregistrée !
          </h2>
          <p className="text-base mb-1" style={{color:"var(--cream)"}}>Merci <strong>{submitted.clientName}</strong></p>
          <p className="text-sm mb-1" style={{color:"var(--muted)"}}>
            {submitted.dish}{submitted.protein?` · ${submitted.protein}`:""}{submitted.side?` · ${submitted.side}`:""}
          </p>
          <p className="text-xs font-semibold mb-3" style={{color:"var(--gold)"}}>
            📅 {orderDay} {orderDate}
          </p>
          {submitted.serviceName && (
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold mb-3"
              style={{background:"#e8f5e9",color:"var(--accent)",border:"1px solid var(--accent)"}}>
              🏢 {submitted.serviceName}
              {submitted.matricule && <span className="font-mono text-xs">· {submitted.matricule}</span>}
            </div>
          )}
          {submitted.location && (
            <p className="text-sm font-semibold mb-2" style={{color:"var(--accent)"}}>📍 {submitted.location}</p>
          )}
          {submitted.deliveryTime && (
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold mb-3"
              style={{background:"#e0f2fe",color:"#0369a1",border:"1px solid #7dd3fc"}}>
              🕐 Livraison prévue à {submitted.deliveryTime}
            </div>
          )}
          {submitted.isPaid && (
            <div className="inline-flex items-center gap-3 px-4 py-2 rounded-full text-sm font-bold mb-6"
              style={{background:"#fff3e0",color:"var(--amber)",border:"1px solid var(--amber)"}}>
              💵 Paiement à la livraison
              {submitted.price > 0 && (
                <span className="font-black text-base" style={{color:"#b45309"}}>
                  — {formatPrice(submitted.price)}
                </span>
              )}
            </div>
          )}
          {hasCoffee && (
            <div className="rounded-2xl px-4 py-4 mb-4 text-center"
              style={{background:"linear-gradient(135deg,#fff8e1,#fff3cd)",border:"2px solid #f59e0b"}}>
              <p className="text-3xl mb-1">☕🎁✨</p>
              <p className="font-black text-base" style={{color:"#92400e"}}>
                Un café vous est offert !
              </p>
              <p className="text-sm font-semibold mt-1" style={{color:"#b45309"}}>
                Votre café vous attend à la livraison 🙌
              </p>
            </div>
          )}

          <a href={waUrl} target="_blank" rel="noreferrer"
            className="flex items-center justify-center gap-2 w-full py-3.5 rounded-2xl font-bold text-sm mb-3"
            style={{background:"#25D366",color:"#fff"}}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
            Notifier le restaurant
          </a>
          <button onClick={()=>setSubmitted(null)}
            className="w-full py-3 rounded-2xl text-sm font-semibold"
            style={{background:"var(--soft)",color:"var(--muted)"}}>
            ← Nouvelle commande
          </button>
        </div>
      </div>
    );
  }

  // ── Page annulation / modification ──────────────────────────────────────
  if (managingOrder) {
    return <ManageOrderPage
      orders={orders}
      onUpdateStatus={onUpdateStatus}
      onBack={()=>setManagingOrder(false)}
      whatsappNumber={WHATSAPP_NUMBER}
    />;
  }

  return (
    <div className="min-h-screen pb-10" style={{background:"var(--bg)"}}>
      {orderingMenu && (
        <OrderModal
          menu={orderingMenu}
          onClose={()=>setOrderingMenu(null)}
          protein={protein} setProtein={setProtein}
          side={side} setSide={setSide}
          services={services}
          orders={orders}
          dayOffset={dayOffset}
          onSubmit={handleOrder}
        />
      )}
      {showSecretMenu && (
        <div className="fixed inset-0 z-50 flex items-center justify-center"
          style={{background:"rgba(0,0,0,.8)"}}
          onClick={()=>setShowSecretMenu(false)}>
          <div className="rounded-2xl p-6 space-y-3 w-72"
            style={{background:"var(--card)",border:"1px solid var(--border)"}}
            onClick={e=>e.stopPropagation()}>
            <p className="text-xs text-center text-gray-500 uppercase tracking-widest mb-4">Accès personnel</p>
            <button onClick={()=>{setShowSecretMenu(false);onSecretAdmin("admin");}}
              className="w-full py-3 rounded-xl font-bold text-sm"
              style={{background:"var(--border)",color:"var(--cream)"}}>
              🔐 Administration
            </button>
            <button onClick={()=>{setShowSecretMenu(false);onSecretAdmin("caisse");}}
              className="w-full py-3 rounded-xl font-bold text-sm"
              style={{background:"var(--border)",color:"var(--cream)"}}>
              🧾 Caisse
            </button>
            <button onClick={()=>setShowSecretMenu(false)}
              className="w-full py-2 text-xs text-gray-600">
              Annuler
            </button>
          </div>
        </div>
      )}
      <header className="relative overflow-hidden" style={{borderBottom:"1px solid var(--border)"}}>
        <div className="relative h-48 overflow-hidden">
          {appConfig?.show_banner !== false && <img src={appConfig?.banner_url || RESTO_BANNER} alt="" className="w-full h-full object-cover" style={{filter:"brightness(0.45)"}}/>}
          <div className="absolute inset-0" style={{background:"linear-gradient(to bottom,transparent 30%,var(--bg) 100%)"}}/>
        </div>
        <div className="relative text-center px-6 pb-6 -mt-12">
          <p className="text-xs tracking-widest uppercase mb-1" style={{color:"var(--gold)"}}>Restaurant</p>
          <h1 onClick={handleLogoTap} className="text-4xl font-black tracking-tight cursor-default select-none"
            style={{fontFamily:"var(--font-display)",color:"var(--cream)"}}>
            {RESTO_NAME}
          </h1>
          <p className="text-gray-400 text-sm mt-1">{offsetDateStr(0)}</p>
          <button onClick={()=>setManagingOrder(true)}
            className="absolute right-3 bottom-3 text-xs px-3 py-1.5 rounded-xl font-semibold"
            style={{background:"var(--gold)",color:"#fff"}}>
            📋 Ma commande
          </button>
        </div>
      </header>

      {/* ── BANDEAU D'EXCUSE (configurable depuis l'admin) ───────── */}
      {appConfig?.show_message !== false && (
      <div className="max-w-lg mx-auto px-4 pt-4">
        <div className="rounded-2xl px-5 py-4 relative overflow-hidden"
          style={{
            background:"linear-gradient(135deg,#1a3a2a 0%,#2d6a4f 60%,#1a3a2a 100%)",
            border:"1px solid #2d6a4f",
            boxShadow:"0 4px 20px rgba(45,106,79,0.25)",
          }}>
          <div className="absolute right-4 top-1/2 -translate-y-1/2 text-5xl opacity-10 pointer-events-none select-none">🕛</div>
          <div className="flex items-start gap-3">
            <div className="text-2xl mt-0.5 flex-shrink-0">🙏</div>
            <div className="space-y-1">
              <p className="font-black text-sm tracking-wide" style={{color:"#86efac"}}>
                {appConfig?.message_titre || "Un message de notre part"}
              </p>
              <p className="text-sm leading-relaxed whitespace-pre-line" style={{color:"#d1fae5"}}>
                {appConfig?.message_texte || ""}
              </p>
              <p className="text-xs font-semibold mt-2" style={{color:"#86efac"}}>
                🚀 Merci pour votre confiance — {RESTO_NAME}
              </p>
            </div>
          </div>
        </div>
      </div>
      )}

      <main className="max-w-lg mx-auto px-4 pt-6 space-y-6">
        {(dayAssign[offsetDay(1)]||[]).length > 0 && (
          <div className="rounded-2xl overflow-hidden relative"
            style={{background:"linear-gradient(135deg,#c8920a 0%,#e8a820 50%,#c8920a 100%)"}}>
            <div className="px-5 py-4">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xl">🛵</span>
                <span className="text-xs font-black uppercase tracking-widest text-white opacity-80">
                  Livraison Gratuite
                </span>
              </div>
              <p className="text-xl font-black text-white leading-tight">
                Commandez votre repas<br/>de demain maintenant !
              </p>
              <p className="text-sm text-white opacity-90 mt-1">
                {(dayAssign[offsetDay(1)]||[]).length} menu{(dayAssign[offsetDay(1)]||[]).length > 1 ? "s" : ""} disponible{(dayAssign[offsetDay(1)]||[]).length > 1 ? "s" : ""} pour{" "}
                <strong>{offsetDayName(1)} {offsetDateStr(1)}</strong>
              </p>
              <button onClick={()=>setDayOffset(1)}
                className="mt-3 px-5 py-2.5 rounded-xl font-black text-sm"
                style={{background:"#fff",color:"#c8920a"}}>
                Voir le menu de demain →
              </button>
            </div>
            <div className="absolute right-4 top-1/2 -translate-y-1/2 text-5xl opacity-20 pointer-events-none">
              🍽️
            </div>
          </div>
        )}
        <section>
          {/* ── Logique temporelle ──
              - Avant 9h30 : afficher Aujourd'hui (commandes ouvertes)
              - De 9h30 à 15h : Aujourd'hui fermé + demain pas encore ouvert → message
              - À partir de 15h : afficher Demain (commandes ouvertes)
              - Le lendemain avant 9h30 : Aujourd'hui = ancien demain (commandes ouvertes)
          ── */}
          {(()=>{
            const now   = new Date();
            const hhmm  = now.getHours()*60 + now.getMinutes();
            // Horaires configurables depuis l'admin
            const parseMins = t => { const [h,m]=(t||"00:00").split(":").map(Number); return h*60+(m||0); };
            const hFermeture = parseMins(horaires?.fermeture_matin || "09:30");
            const hDemain    = parseMins(horaires?.ouverture_demain || "13:00");

            const todayMenus  = (dayAssign[offsetDay(0)]||[]).map(id=>menuLib.find(m=>m.id===id)).filter(Boolean);
            const demainMenus = (dayAssign[offsetDay(1)]||[]).map(id=>menuLib.find(m=>m.id===id)).filter(Boolean);

            const todayOpen    = hhmm < hFermeture;
            const demainOpen   = hhmm >= hDemain;
            const creneauFerme = !todayOpen && !demainOpen;

            const fmtH = mins => `${String(Math.floor(mins/60)).padStart(2,"0")}h${String(mins%60).padStart(2,"0")}`;

            // Auto-sélectionner selon l'heure si pas encore sélectionné
            // (géré via useEffect dans ClientPage — on utilise juste l'affichage ici)

            const MenuCard = ({menu, offset}) => {
              // ⚠️ AUCUN PRIX affiché sur les cartes — le prix n'est visible que lors du choix "cash" dans la modal
              return (
              <div key={menu.id} className="rounded-2xl overflow-hidden"
                style={{border:"1px solid var(--border)",background:"var(--card)"}}>
                {menu.imageUrl ? (
                  <div className="relative h-44 overflow-hidden">
                    <img src={menu.imageUrl} alt={menu.label} className="w-full h-full object-cover" style={{filter:"brightness(0.65)"}}/>
                    <div className="absolute inset-0" style={{background:"linear-gradient(to top,rgba(15,11,7,.95) 0%,transparent 50%)"}}/>
                    <div className="absolute bottom-0 left-0 right-0 p-4 flex items-end justify-between">
                      <div>
                        <p className="text-lg font-black" style={{color:"var(--gold)",fontFamily:"var(--font-display)"}}>{menu.label}</p>
                        <p className="text-xs text-gray-400 mt-0.5">{menu.proteins?.join(" · ")}</p>
                        {menu.hasSides && menu.sides?.length > 0 && (
                          <p className="text-xs mt-0.5" style={{color:"rgba(255,255,255,.5)"}}>
                            🍚 {menu.sides.join(" · ")}
                          </p>
                        )}
                      </div>
                      <button
                        onClick={()=>{ setOrderingMenu(menu); setDayOffset(offset); setProtein(menu.proteins?.[0]||""); setSide(menu.hasSides&&menu.sides?.length?menu.sides[0]:""); }}
                        className="px-4 py-2 rounded-xl font-black text-sm flex-shrink-0 ml-3"
                        style={{background:"var(--gold)",color:"#1a0f00"}}>
                        Commander →
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="px-4 py-4 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-base" style={{color:"var(--cream)",fontFamily:"var(--font-display)"}}>{menu.label}</p>
                      <p className="text-xs text-gray-500 mt-0.5">{menu.proteins?.join(" · ")}</p>
                      {menu.hasSides && menu.sides?.length > 0 && (
                        <p className="text-xs mt-0.5" style={{color:"var(--muted)"}}>🍚 {menu.sides.join(" · ")}</p>
                      )}
                    </div>
                    <button
                      onClick={()=>{ setOrderingMenu(menu); setDayOffset(offset); setProtein(menu.proteins?.[0]||""); setSide(menu.hasSides&&menu.sides?.length?menu.sides[0]:""); }}
                      className="px-4 py-2 rounded-xl font-black text-sm flex-shrink-0"
                      style={{background:"var(--gold)",color:"#1a0f00"}}>
                      Commander →
                    </button>
                  </div>
                )}
              </div>
              );
            };

            return (
              <div className="space-y-4">

                {/* ── AUJOURD'HUI ── */}
                {todayMenus.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <h2 className="font-black text-base" style={{color:"var(--cream)"}}>
                          📅 Aujourd'hui
                        </h2>
                        <p className="text-xs" style={{color:"var(--muted)"}}>{offsetDateStr(0)}</p>
                      </div>
                      {todayOpen ? (
                        <span className="text-xs font-bold px-3 py-1.5 rounded-full"
                          style={{background:"#e8f5e9",color:"var(--accent)"}}>
                          ✅ Commandes ouvertes
                        </span>
                      ) : (
                        <span className="text-xs font-bold px-3 py-1.5 rounded-full"
                          style={{background:"var(--soft)",color:"var(--muted)"}}>
                          🔒 Fermé après 9h30
                        </span>
                      )}
                    </div>
                    {todayOpen ? (
                      <div className="space-y-2">
                        {todayMenus.map(menu=><MenuCard key={menu.id} menu={menu} offset={0}/>)}
                      </div>
                    ) : (
                      <div className="rounded-xl px-4 py-4 text-center"
                        style={{background:"var(--card)",border:"1px dashed var(--border)"}}>
                        <p className="text-2xl mb-2">🕘</p>
                        <p className="font-bold text-sm" style={{color:"var(--muted)"}}>
                          Les commandes d'aujourd'hui sont fermées.
                        </p>
                        <p className="text-xs mt-1" style={{color:"var(--muted)"}}>
                          Les commandes s'arrêtent à {fmtH(hFermeture)}.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* ── CRÉNEAU FERMÉ — rien à commander ── */}
                {creneauFerme && demainMenus.length === 0 && todayMenus.length === 0 && (
                  <div className="rounded-xl px-4 py-6 text-center"
                    style={{background:"var(--card)",border:"1px solid var(--border)"}}>
                    <p className="text-3xl mb-2">🍽️</p>
                    <p className="font-bold text-sm" style={{color:"var(--muted)"}}>Pas de menu disponible pour le moment.</p>
                    <p className="text-xs mt-1" style={{color:"var(--muted)"}}>Revenez à partir de {fmtH(hDemain)} pour commander demain.</p>
                  </div>
                )}

                {/* ── DEMAIN ── */}
                {demainMenus.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <h2 className="font-black text-base" style={{color:"var(--cream)"}}>
                          🛵 Demain
                        </h2>
                        <p className="text-xs" style={{color:"var(--muted)"}}>{offsetDateStr(1)}</p>
                      </div>
                      {demainOpen ? (
                        <span className="text-xs font-bold px-3 py-1.5 rounded-full"
                          style={{background:"linear-gradient(135deg,var(--accent),#22c55e)",color:"#fff",boxShadow:"0 2px 8px rgba(34,197,94,.3)"}}>
                          🎉 Livraison gratuite !
                        </span>
                      ) : (
                        <span className="text-xs font-bold px-3 py-1.5 rounded-full"
                          style={{background:"var(--soft)",color:"var(--muted)"}}>
                          Ouverture à 15h
                        </span>
                      )}
                    </div>
                    {demainOpen ? (
                      <div className="space-y-2">
                        {demainMenus.map(menu=><MenuCard key={menu.id} menu={menu} offset={1}/>)}
                      </div>
                    ) : (
                      <div className="rounded-xl px-4 py-4 text-center"
                        style={{background:"var(--card)",border:"1px dashed var(--border)"}}>
                        <p className="text-2xl mb-2">⏳</p>
                        <p className="font-bold text-sm" style={{color:"var(--muted)"}}>
                          Les commandes pour demain ouvrent à {fmtH(hDemain)}.
                        </p>
                        <p className="text-xs mt-1" style={{color:"var(--muted)"}}>
                          Revenez à {fmtH(hDemain)} pour commander !
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* ── Rien du tout ── */}
                {todayMenus.length===0 && demainMenus.length===0 && (
                  <div className="rounded-xl px-4 py-8 text-center"
                    style={{background:"var(--card)",border:"1px solid var(--border)"}}>
                    <p className="text-4xl mb-3">🍽️</p>
                    <p className="font-bold text-sm" style={{color:"var(--muted)"}}>Aucun menu disponible.</p>
                    <p className="text-xs mt-1" style={{color:"var(--muted)"}}>Le programme sera mis à jour prochainement.</p>
                  </div>
                )}

              </div>
            );
          })()}
        </section>

      </main>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// ADMIN
// ═══════════════════════════════════════════════════════════════════════════
function AdminPage({ menuLib, dayAssign, services, orders, horaires, appConfig, ordersDbError, onSaveConfig, onDeleteOrder, onBack }) {
  const [tab, setTab] = useState("orders");
  const [localLib, setLocalLib]       = useState(menuLib);
  const [localAssign, setLocalAssign] = useState(dayAssign);
  const [localSvc, setLocalSvc]       = useState(services);
  const [newOrderAlert, setNewOrderAlert] = useState(null);
  const [unreadCount, setUnreadCount]    = useState(0);
  const prevOrderCount = useRef(orders.length);
  const audioCtxRef   = useRef(null);

  // Son de notification via Web Audio API
  const playNotifSound = () => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      audioCtxRef.current = ctx;
      const playTone = (freq, start, dur) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.connect(g); g.connect(ctx.destination);
        o.frequency.value = freq;
        o.type = "sine";
        g.gain.setValueAtTime(0, ctx.currentTime + start);
        g.gain.linearRampToValueAtTime(0.4, ctx.currentTime + start + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
        o.start(ctx.currentTime + start);
        o.stop(ctx.currentTime + start + dur);
      };
      playTone(880, 0,    0.12);
      playTone(1100, 0.13, 0.12);
      playTone(1320, 0.26, 0.18);
    } catch(e) { /* silencieux si bloqué */ }
  };

  // Détection nouvelle commande
  useEffect(()=>{
    if (orders.length > prevOrderCount.current) {
      const latest = orders[0];
      setNewOrderAlert(latest);
      setUnreadCount(c => c + (orders.length - prevOrderCount.current));
      playNotifSound();
      setTimeout(()=>setNewOrderAlert(null), 5000);
    }
    prevOrderCount.current = orders.length;
  },[orders]);

  // Reset badge quand on va sur Commandes
  useEffect(()=>{ if(tab==="orders") setUnreadCount(0); },[tab]);

  useEffect(()=>setLocalLib(menuLib),      [menuLib]);
  useEffect(()=>setLocalAssign(dayAssign), [dayAssign]);
  useEffect(()=>setLocalSvc(services),     [services]);

  const save = (lib,assign,svc,hor,app) => onSaveConfig(lib??localLib, assign??localAssign, svc??localSvc, hor??horaires, app??appConfig);

  return (
    <div className="min-h-screen pb-10" style={{background:"var(--bg)"}}>
      <header className="py-5 px-6 text-center relative" style={{borderBottom:"1px solid var(--border)"}}>
        <button onClick={onBack} className="absolute left-4 top-1/2 -translate-y-1/2 text-xs text-gray-500 hover:text-gray-300">← Menu</button>
        <p className="text-xs tracking-widest uppercase mb-0.5" style={{color:"var(--gold)"}}>Administration</p>
        <h1 className="text-xl font-black" style={{fontFamily:"var(--font-display)",color:"var(--cream)"}}>{RESTO_NAME}</h1>
      </header>
      {newOrderAlert && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 max-w-xs w-full px-4"
          style={{animation:"slideDown .3s ease"}}>
          <style>{`@keyframes slideDown{from{opacity:0;transform:translateX(-50%) translateY(-20px)}to{opacity:1;transform:translateX(-50%) translateY(0)}}`}</style>
          <div className="rounded-2xl px-4 py-3 shadow-2xl flex items-center gap-3"
            style={{background:"#0d2a1a",border:"2px solid #059669"}}>
            <span className="text-2xl">🔔</span>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-black text-emerald-400">Nouvelle commande !</p>
              <p className="text-xs text-gray-300 truncate">{newOrderAlert.client_name} — {newOrderAlert.dish}</p>
            </div>
          </div>
        </div>
      )}

      <div className="flex border-b overflow-x-auto" style={{borderColor:"var(--border)"}}>
        {[
          {id:"orders",   label:"📦 Commandes"},
          {id:"planning", label:"📅 Planning"},
          {id:"library",  label:"🍽️ Plats"},
          {id:"services", label:"🏢 Services"},
          {id:"horaires",  label:"🕐 Horaires"},
          {id:"apparence", label:"🎨 Apparence"},
        ].map(t=>(
          <button key={t.id} onClick={()=>setTab(t.id)}
            className="flex-shrink-0 px-4 py-3 text-xs font-semibold whitespace-nowrap relative"
            style={{color:tab===t.id?"var(--gold)":"var(--muted)",borderBottom:tab===t.id?"2px solid var(--gold)":"2px solid transparent"}}>
            {t.label}
            {t.id==="orders" && unreadCount > 0 && (
              <span className="absolute top-1.5 right-1 min-w-[18px] h-[18px] rounded-full text-[10px] font-black flex items-center justify-center px-1"
                style={{background:"#ef4444",color:"#fff"}}>
                {unreadCount}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="max-w-2xl mx-auto px-4 pt-5">
        {tab==="orders"   && <OrdersTab   orders={orders} services={services} menuLib={menuLib} onDeleteOrder={onDeleteOrder} dbError={ordersDbError}/>}
        {tab==="planning" && <PlanningTab localLib={localLib} localAssign={localAssign} setLocalAssign={a=>{setLocalAssign(a);save(null,a,null);}}/>}
        {tab==="library"  && <LibraryTab  localLib={localLib} setLocalLib={l=>{setLocalLib(l);save(l,null,null);}}/>}
        {tab==="services" && <ServicesTab localSvc={localSvc} setLocalSvc={s=>{setLocalSvc(s);save(null,null,s);}}/>}
        {tab==="horaires"  && <HorairesTab  horaires={horaires} onSave={hor=>save(null,null,null,hor)}/>}
        {tab==="apparence" && <ApparenceTab appConfig={appConfig} onSave={app=>save(null,null,null,null,app)}/>}
      </div>
    </div>
  );
}

// ── ORDERS ────────────────────────────────────────────────────────────────
function OrdersTab({ orders, services, menuLib, onDeleteOrder, dbError }) {
  const tomorrow = (() => { const d=new Date(); d.setDate(d.getDate()+1); return d.toLocaleDateString("fr-FR"); })();
  const [filterDate, setFilterDate]     = useState(todayStr());
  const [filterSvc,  setFilterSvc]      = useState("");
  const [filterVersion, setFilterVersion] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [confirmMarkAll, setConfirmMarkAll] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);

  const handleDelete = async (id) => {
    if (confirmDelete === id) {
      await onDeleteOrder(id);
      setConfirmDelete(null);
    } else {
      setConfirmDelete(id);
      setTimeout(() => setConfirmDelete(null), 3000);
    }
  };

  const handleStatus = async (o, status) => {
    if (o.status === "invoiced") return;
    if ((o.status === "delivered" || o.status === "paid") && status === "cancelled") return;
    try { await updateOrderStatus(o.id, { status }); } catch(e) { alert(e.message); }
  };

  const handleMarkAllDelivered = async () => {
    const toMark = filtered.filter(o => o.status !== "cancelled" && o.status !== "delivered" && o.status !== "paid" && o.status !== "invoiced");
    if (!toMark.length) return;
    if (!confirmMarkAll) { setConfirmMarkAll(true); return; }
    for (const o of toMark) {
      try { await updateOrderStatus(o.id, { status: "delivered" }); } catch(e) {}
    }
    setConfirmMarkAll(false);
  };

  const filtered = orders.filter(o=>{
    if (filterDate && o.date!==filterDate) return false;
    if (filterSvc  && o.service_id!==filterSvc) return false;
    if (filterVersion==="premium"  && !o.is_premium) return false;
    if (filterVersion==="standard" &&  o.is_premium) return false;
    return true;
  });
  const active    = filtered.filter(o => o.status !== "cancelled");
  const cancelled = filtered.filter(o => o.status === "cancelled");
  const pending   = active.filter(o => !o.status || o.status === "pending");
  const offerts   = active.filter(o=>!o.is_paid);
  const especes   = active.filter(o=>o.is_paid);

  const doubles = (() => {
    const map = {};
    filtered.filter(o=>o.member_code&&o.status!=="cancelled").forEach(o=>{
      const key = o.member_code+"|"+o.date;
      if (!map[key]) map[key] = [];
      map[key].push(o);
    });
    return Object.values(map).filter(arr=>arr.length>1);
  })();
  const doublesIds = new Set(doubles.flat().map(o=>o.id));

  const detailStats = (() => {
    const map = {};
    // Inclure toutes les commandes actives (offerts + espèces + premium)
    active.forEach(o => {
      const key = [o.dish, o.protein, o.side].filter(Boolean).join("||");
      if (!map[key]) map[key] = { dish:o.dish, protein:o.protein||"", side:o.side||"", menu_id:o.menu_id, count:0, premiumCount:0, cashCount:0 };
      map[key].count++;
      if (o.is_premium) map[key].premiumCount++;
      else if (o.is_paid) map[key].cashCount++;
    });
    return Object.values(map).sort((a,b)=>b.count-a.count);
  })();

  // Dates triées : Demain en haut, Aujourd'hui en 2e, puis les 5 dernières, puis calendrier
  const allDates = [...new Set(orders.map(o=>o.date).filter(Boolean))].sort().reverse();
  const hasTomorrow = allDates.includes(tomorrow);
  const hasToday    = allDates.includes(todayStr());
  const otherDates  = allDates.filter(d => d !== tomorrow && d !== todayStr());
  const recentDates = otherDates.slice(0, 5);

  const statusLabel = (o) => {
    if (o.status === "invoiced")  return { txt:"📋 Facturé",  bg:"#e0f2fe", col:"#0369a1" };
    if (o.status === "paid")      return { txt:"💵 Encaissé", bg:"#fef3c7", col:"#b45309" };
    if (o.status === "delivered") return { txt:"🛵 Livré",    bg:"#d1fae5", col:"#065f46" };
    if (o.status === "cancelled") return { txt:"✕ Annulé",   bg:"#f1f5f9", col:"#94a3b8" };
    return { txt:"⏳ Attente", bg:"#fef9c3", col:"#a16207" };
  };

  const canCancel   = (o) => o.status !== "cancelled" && o.status !== "invoiced" && o.status !== "delivered" && o.status !== "paid";
  const canDeliver  = (o) => o.status !== "cancelled" && o.status !== "invoiced" && o.status !== "delivered" && o.status !== "paid";
  const canEncaisse = (o) => o.status !== "cancelled" && o.status !== "invoiced" && o.status !== "paid";

  return (
    <div className="space-y-5">
      {dbError && (
        <div className="rounded-xl px-4 py-3 space-y-1" style={{background:"#2a0a0a",border:"1px solid #ef4444"}}>
          <p className="text-xs font-black text-red-400">🚨 Erreur base de données</p>
          <p className="text-xs text-red-300 font-mono break-all">{dbError}</p>
        </div>
      )}
      {doubles.length > 0 && (
        <div className="rounded-xl px-4 py-3 space-y-2" style={{background:"#2a1500",border:"2px solid #f97316"}}>
          <p className="text-sm font-black" style={{color:"#f97316"}}>⚠️ {doubles.length} doublon{doubles.length>1?"s":""} détecté{doubles.length>1?"s":""}</p>
          {doubles.map((d,i)=>(
            <div key={i} className="flex items-center gap-2 text-xs" style={{color:"#fdba74"}}>
              <span className="font-mono font-bold">🪪 {d[0].member_code}</span>
              <span style={{color:"#f97316"}}>—</span>
              <span>{d[0].date}</span>
              <span className="font-bold" style={{color:"#f97316"}}>{d.length}× commandes</span>
            </div>
          ))}
        </div>
      )}

      {/* ── FILTRE DATES : Demain > Aujourd'hui > récents > calendrier ── */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2 items-center">
          {hasTomorrow && (
            <button onClick={()=>setFilterDate(tomorrow)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold"
              style={{background:filterDate===tomorrow?"#2d6a4f":"var(--soft)",color:filterDate===tomorrow?"#fff":"var(--accent)",border:`1.5px solid ${filterDate===tomorrow?"#2d6a4f":"var(--border)"}`}}>
              📅 Demain
            </button>
          )}
          {hasToday && (
            <button onClick={()=>setFilterDate(todayStr())}
              className="px-3 py-1.5 rounded-xl text-xs font-bold"
              style={{background:filterDate===todayStr()?"var(--gold)":"var(--soft)",color:filterDate===todayStr()?"#fff":"var(--cream)",border:`1.5px solid ${filterDate===todayStr()?"var(--gold)":"var(--border)"}`}}>
              🗓️ Aujourd'hui
            </button>
          )}
          {recentDates.map(d=>{
            // Label court : "Hier", "Avant-hier", ou "Lun 05/05"
            const dayNames = ["Dim","Lun","Mar","Mer","Jeu","Ven","Sam"];
            const getShortLabel = (dateStr) => {
              if (dateStr === offsetDateStr(-1)) return "Hier";
              if (dateStr === offsetDateStr(-2)) return "Avant-hier";
              try {
                const [dd,mm,yyyy] = dateStr.split("/");
                const d2 = new Date(+yyyy, +mm-1, +dd);
                return `${dayNames[d2.getDay()]} ${dd}/${mm}`;
              } catch { return dateStr; }
            };
            return (
              <button key={d} onClick={()=>setFilterDate(d)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold"
                style={{background:filterDate===d?"var(--amber)":"var(--soft)",color:filterDate===d?"#fff":"var(--muted)",border:`1.5px solid ${filterDate===d?"var(--amber)":"var(--border)"}`}}>
                {getShortLabel(d)}
              </button>
            );
          })}
          <button onClick={()=>{ setFilterDate(""); setShowDatePicker(false); }}
            className="px-3 py-1.5 rounded-xl text-xs font-bold"
            style={{background:filterDate===""?"#374151":"var(--soft)",color:filterDate===""?"#fff":"var(--muted)",border:`1.5px solid ${filterDate===""?"#374151":"var(--border)"}`}}>
            Tout
          </button>
          {otherDates.length > 5 && (
            <button onClick={()=>setShowDatePicker(v=>!v)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold"
              style={{background:"var(--soft)",color:"var(--muted)",border:"1.5px solid var(--border)"}}>
              📆 Plus…
            </button>
          )}
        </div>
        {showDatePicker && (
          <select value={filterDate} onChange={e=>{setFilterDate(e.target.value);setShowDatePicker(false);}}
            className="w-full rounded-xl px-3 py-2 text-sm outline-none"
            style={{background:"var(--card)",border:"1px solid var(--border)",color:"var(--cream)"}}>
            <option value="">Toutes les dates</option>
            {allDates.map(d=><option key={d} value={d}>{relativeDateLabel(d)}</option>)}
          </select>
        )}
      </div>

      {/* Filtres service + version */}
      <div className="flex gap-2 flex-wrap">
        <select value={filterSvc} onChange={e=>setFilterSvc(e.target.value)}
          className="flex-1 rounded-xl px-3 py-2 text-sm outline-none"
          style={{background:"var(--card)",border:"1px solid var(--border)",color:"var(--cream)"}}>
          <option value="">Tous les services</option>
          {services.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={filterVersion} onChange={e=>setFilterVersion(e.target.value)}
          className="rounded-xl px-3 py-2 text-sm outline-none"
          style={{background:"var(--card)",border:"1px solid var(--border)",color:"var(--cream)"}}>
          <option value="">Toutes versions</option>
          <option value="standard">Standard</option>
          <option value="premium">✦ Premium</option>
        </select>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        {[
          {label:"Total",   val:active.length,   color:"var(--cream)"},
          {label:"Offerts", val:offerts.length,  color:"#34d399"},
          {label:"Espèces", val:especes.length,  color:"var(--amber)"},
        ].map(s=>(
          <div key={s.label} className="rounded-xl p-3 text-center" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
            <p className="text-xl font-black truncate" style={{color:s.color}}>{s.val}</p>
            <p className="text-xs text-gray-500">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Stats plats */}
      {detailStats.length>0&&(
        <div className="rounded-xl p-4" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
          <p className="text-xs font-bold uppercase tracking-wider mb-3" style={{color:"var(--gold)"}}>
            🍽️ Plats commandés ({active.length} total)
          </p>
          <div className="space-y-3">
            {detailStats.map((s,i)=>{
              const menu = menuLib.find(m=>m.id===s.menu_id);
              const pct  = Math.min(100, s.count / active.length * 100);
              const serviceCount = s.count - s.premiumCount - s.cashCount;
              return (
                <div key={i} className="flex items-center gap-3">
                  {menu?.imageUrl
                    ? <img src={menu.imageUrl} alt="" className="w-10 h-10 rounded-lg object-cover flex-shrink-0"/>
                    : <div className="w-10 h-10 rounded-lg flex-shrink-0 flex items-center justify-center text-lg" style={{background:"var(--bg)"}}>🍽️</div>
                  }
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold truncate" style={{color:"var(--cream)"}}>
                      {s.dish}
                      {s.protein && <span style={{color:"var(--gold)"}}> · {s.protein}</span>}
                      {s.side    && <span style={{color:"var(--accent)"}}> · {s.side}</span>}
                    </p>
                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                      {serviceCount > 0 && <span className="text-xs px-1.5 py-0.5 rounded-full font-semibold" style={{background:"#d1fae5",color:"#065f46"}}>🎁 {serviceCount}</span>}
                      {s.cashCount > 0 && <span className="text-xs px-1.5 py-0.5 rounded-full font-semibold" style={{background:"#fef3c7",color:"#b45309"}}>💵 {s.cashCount}</span>}
                      {s.premiumCount > 0 && <span className="text-xs px-1.5 py-0.5 rounded-full font-semibold" style={{background:"#1a1000",color:"#c8920a",border:"1px solid #c8920a"}}>✦ {s.premiumCount}</span>}
                    </div>
                    <div className="mt-1 h-1.5 rounded-full overflow-hidden" style={{background:"var(--border)"}}>
                      <div className="h-full rounded-full transition-all" style={{width:`${pct}%`,background:"var(--gold)"}}/>
                    </div>
                  </div>
                  <span className="text-lg font-black flex-shrink-0 min-w-[28px] text-right" style={{color:"var(--gold)"}}>{s.count}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── BOUTONS PDF ── */}
      {filtered.length>0&&(
        <div className="space-y-2">
          {/* Étiquettes — 3 en 1 colonne */}
          <div className="grid grid-cols-3 gap-2">
            <button onClick={()=>printEtiquettes(active, filterDate, false)}
              className="py-3 rounded-xl font-bold text-xs"
              style={{background:"var(--soft)",color:"var(--cream)",border:"1px solid var(--border)"}}>
              🏷️ Étiq. Tout ({active.length})
            </button>
            <button onClick={()=>printEtiquettes(active.filter(o=>!o.is_premium&&!o.is_paid), filterDate, false)}
              className="py-3 rounded-xl font-bold text-xs"
              style={{background:"#e8f5e9",color:"#065f46",border:"1px solid #6ee7b7"}}>
              🏷️ Services ({active.filter(o=>!o.is_paid).length})
            </button>
            <button onClick={()=>printEtiquettes(active.filter(o=>o.is_premium), filterDate, true)}
              className="py-3 rounded-xl font-bold text-xs"
              style={{background:"#1a0f00",color:"var(--gold)",border:"1px solid var(--gold)"}}>
              ✦ Premium ({active.filter(o=>o.is_premium).length})
            </button>
          </div>
          {/* Récap PDF commandes */}
          <button onClick={()=>printPDF(active, filterDate)}
            className="w-full py-3 rounded-xl font-bold text-sm"
            style={{background:"#1e3a5f",border:"1px solid #2d5a8e",color:"#93c5fd"}}>
            🖨️ Récapitulatif PDF ({active.length} commandes)
          </button>
        </div>
      )}

      {/* ── BOUTON TOUT MARQUER LIVRÉ ── */}
      {pending.length > 0 && (
        <button onClick={handleMarkAllDelivered}
          className="w-full py-3 rounded-xl font-bold text-sm"
          style={{background:confirmMarkAll?"#065f46":"var(--soft)",color:confirmMarkAll?"#fff":"var(--accent)",border:`2px solid ${confirmMarkAll?"#065f46":"var(--accent)"}`}}>
          {confirmMarkAll
            ? `✓ Confirmer — marquer ${pending.length} commande${pending.length>1?"s":""} livrée${pending.length>1?"s":""}`
            : `🛵 Tout marquer Livré (${pending.length})`}
        </button>
      )}

      {/* ── LISTE COMMANDES ── */}
      {[
        {list:offerts, label:"Offerts par service", dotColor:"#34d399", accentColor:"#34d399"},
        {list:especes, label:"Espèces",             dotColor:"#f59e0b", accentColor:"#f59e0b"},
      ].map(({list,label,dotColor,accentColor}) => list.length > 0 && (
        <div key={label}>
          <div className="flex items-center gap-2 mb-2 px-1">
            <span className="w-2 h-2 rounded-full" style={{background:dotColor}}/>
            <p className="text-xs font-bold uppercase tracking-wider" style={{color:dotColor}}>
              {label} ({list.length})
            </p>
          </div>
          <div className="space-y-2">
            {list.map(o=>{
              const sl = statusLabel(o);
              return (
                <div key={o.id} className="rounded-xl overflow-hidden"
                  style={{
                    background: o.is_premium
                      ? "linear-gradient(135deg,#1a1000 0%,#1f1400 100%)"
                      : "var(--card)",
                    border: doublesIds.has(o.id) ? "2px solid #f97316"
                      : o.is_premium ? "2px solid #c8920a" : "1px solid var(--border)",
                    opacity: o.status==="cancelled" ? 0.5 : 1,
                    boxShadow: o.is_premium ? "0 4px 20px rgba(200,146,10,.2)" : "var(--shadow)",
                  }}>
                  {o.is_premium && (
                    <div style={{background:"linear-gradient(135deg,#c8920a,#e8a820)",padding:"4px 12px",display:"flex",alignItems:"center",gap:6}}>
                      <span style={{fontSize:11}}>✦</span>
                      <span style={{fontFamily:"var(--font-display)",fontSize:10,fontWeight:900,color:"#0a0a0a",letterSpacing:2,textTransform:"uppercase"}}>Commande Premium</span>
                    </div>
                  )}
                  <div className="p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-bold text-sm" style={{color:o.is_premium?"var(--gold)":"var(--cream)"}}>{o.client_name}</p>
                          <p className="text-xs" style={{color:"var(--muted)"}}>{o.phone}</p>
                          {o.member_code && (
                            <span className="font-mono text-xs px-1.5 py-0.5 rounded" style={{background:"var(--soft)",color:"var(--gold)"}}>
                              🪪 {o.member_code}
                            </span>
                          )}
                          {/* Badge statut */}
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full"
                            style={{background:sl.bg,color:sl.col}}>
                            {sl.txt}
                          </span>
                        </div>
                        <p className="text-sm font-semibold mt-1" style={{color:accentColor}}>
                          🍽️ {o.dish}{o.protein?` · ${o.protein}`:""}{o.side?` · ${o.side}`:""}
                        </p>
                        <div className="flex items-center gap-3 flex-wrap mt-0.5">
                          <p className="text-xs font-medium" style={{color:"var(--accent)"}}>📍 {o.delivery_location||"—"}</p>
                          <p className="text-xs" style={{color:"var(--muted)"}}>{o.service_name||"—"}</p>
                          {/* Prix : cash/premium visible ici. Service offert = affiché en Facturation uniquement */}
                          {(o.is_paid || o.is_premium) && o.price>0 && (
                            <p className="text-xs font-bold" style={{color:o.is_premium?"#c8920a":"var(--amber)"}}>
                              💰 {formatPrice(o.price)}
                            </p>
                          )}
                          {!o.is_paid && !o.is_premium && o.service_name && o.service_name !== "Pas de service" && (
                            <span className="text-xs px-1.5 py-0.5 rounded font-bold" style={{background:"#d1fae5",color:"#065f46"}}>🎁 Offert</span>
                          )}
                        </div>
                        <p className="text-xs mt-0.5" style={{color:"var(--muted)"}}>📅 {o.date} à {o.time}</p>

                        <p className="text-xs mt-0.5" style={{color:"var(--muted)"}}>📅 {o.date} à {o.time}</p>
                      </div>
                    </div>
                    {/* ── Boutons d'action ── */}
                    {o.status !== "cancelled" && (
                      <div className="flex gap-1.5 flex-wrap pt-1">
                        {canDeliver(o) && (
                          <button onClick={()=>handleStatus(o,"delivered")}
                            className="text-xs px-3 py-1.5 rounded-lg font-bold flex-shrink-0"
                            style={{background:"#d1fae5",color:"#065f46",border:"1px solid #6ee7b7"}}>
                            🛵 Livré
                          </button>
                        )}
                        {canEncaisse(o) && (
                          <button onClick={()=>handleStatus(o,"paid")}
                            className="text-xs px-3 py-1.5 rounded-lg font-bold flex-shrink-0"
                            style={{background:"#fef3c7",color:"#b45309",border:"1px solid #fcd34d"}}>
                            💵 Encaissé
                          </button>
                        )}
                        {canCancel(o) && (
                          <button onClick={()=>handleDelete(o.id)}
                            className="text-xs px-2 py-1.5 rounded-lg flex-shrink-0 font-bold"
                            style={{background:confirmDelete===o.id?"#ef4444":"var(--soft)",color:confirmDelete===o.id?"#fff":"#ef4444",minWidth:60,textAlign:"center"}}>
                            {confirmDelete===o.id?"✓ Confirmer":"✕ Annuler"}
                          </button>
                        )}
                        {(o.status==="delivered"||o.status==="paid"||o.status==="invoiced") && !canCancel(o) && (
                          <span className="text-xs px-2 py-1.5 rounded-lg" style={{color:"var(--muted)",background:"var(--soft)"}}>
                            🔒 Verrouillé
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {active.length===0 && cancelled.length===0 &&(
        <div className="text-center py-10">
          <p style={{color:"var(--muted)"}}>
            {orders.length===0 ? "Aucune commande en base." : `Aucune commande${filterDate?` pour le ${filterDate}`:""}.`}
          </p>
        </div>
      )}
      {cancelled.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-2 px-1">
            <span className="w-2 h-2 rounded-full bg-gray-400"/>
            <p className="text-xs font-bold uppercase tracking-wider text-gray-400">Annulées ({cancelled.length})</p>
          </div>
          <div className="space-y-2">
            {cancelled.map(o=>(
              <div key={o.id} className="rounded-xl p-3 opacity-50" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
                <div className="flex items-center gap-2">
                  <span className="text-xs px-2 py-0.5 rounded-full bg-gray-200 text-gray-500 font-bold">Annulée</span>
                  <p className="text-sm font-semibold line-through" style={{color:"var(--muted)"}}>{o.client_name}</p>
                  <p className="text-xs" style={{color:"var(--muted)"}}>{o.date} {o.time}</p>
                </div>
                <p className="text-xs mt-1" style={{color:"var(--muted)"}}>
                  {o.dish}{o.protein?` · ${o.protein}`:""}{o.side?` · ${o.side}`:""}— {o.service_name||"Cash"}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── PLANNING ──────────────────────────────────────────────────────────────
function PlanningTab({ localLib, localAssign, setLocalAssign }) {
  const [viewMode, setViewMode] = useState("mobile"); // "mobile" | "grille"

  const toggleDay = (dayId, menuId) => {
    const curr = localAssign[dayId]||[];
    setLocalAssign({...localAssign,[dayId]:
      curr.includes(menuId)?curr.filter(x=>x!==menuId):[...curr,menuId]
    });
  };

  const toggleAllDays = (menuId) => {
    const allChecked = DAYS.every(d=>(localAssign[d.id]||[]).includes(menuId));
    const newAssign = {...localAssign};
    DAYS.forEach(d=>{
      const curr = newAssign[d.id]||[];
      newAssign[d.id] = allChecked
        ? curr.filter(x=>x!==menuId)
        : curr.includes(menuId) ? curr : [...curr,menuId];
    });
    setLocalAssign(newAssign);
  };

  const toggleAllMenus = (dayId) => {
    const curr = localAssign[dayId]||[];
    const allChecked = localLib.every(m=>curr.includes(m.id));
    setLocalAssign({...localAssign,[dayId]: allChecked ? [] : localLib.map(m=>m.id)});
  };

  const DAY_SHORT = {1:"Lu",2:"Ma",3:"Me",4:"Je",5:"Ve",6:"Sa",0:"Di"};

  if (localLib.length===0) return (
    <div className="rounded-xl p-6 text-center" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
      <p className="text-sm" style={{color:"var(--muted)"}}>Aucun plat configuré — allez dans l'onglet 🍽️ Plats</p>
    </div>
  );

  return (
    <div className="space-y-3">
      {/* Bascule vue */}
      <div className="flex items-center justify-between">
        <p className="text-xs" style={{color:"var(--muted)"}}>Sauvegarde automatique.</p>
        <div className="flex gap-1 rounded-xl p-1" style={{background:"var(--soft)"}}>
          {[{id:"mobile",label:"📱 Mobile"},{id:"grille",label:"📊 Grille"}].map(v=>(
            <button key={v.id} onClick={()=>setViewMode(v.id)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold"
              style={{
                background: viewMode===v.id ? "var(--gold)" : "transparent",
                color: viewMode===v.id ? "#1a0f00" : "var(--muted)",
              }}>
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── VUE MOBILE — chaque plat avec ses jours en chips ── */}
      {viewMode==="mobile" && (
        <div className="space-y-2">
          {localLib.map(menu=>{
            const activeDays = DAYS.filter(d=>(localAssign[d.id]||[]).includes(menu.id));
            const allOn = DAYS.every(d=>(localAssign[d.id]||[]).includes(menu.id));
            return (
              <div key={menu.id} className="rounded-xl p-3"
                style={{background:"var(--card)",border:`1px solid ${activeDays.length>0?"var(--gold)":"var(--border)"}`}}>
                {/* Nom + image + bouton Tous */}
                <div className="flex items-center gap-3 mb-2">
                  {menu.imageUrl && <img src={menu.imageUrl} alt="" className="w-10 h-10 rounded-lg object-cover flex-shrink-0"/>}
                  <p className="text-sm font-bold flex-1 min-w-0 truncate" style={{color:"var(--cream)"}}>{menu.label}</p>
                  <button onClick={()=>toggleAllDays(menu.id)}
                    className="text-xs px-2 py-1 rounded-lg font-bold flex-shrink-0"
                    style={{
                      background: allOn ? "var(--gold)" : "var(--soft)",
                      color: allOn ? "#1a0f00" : "var(--muted)",
                      border: `1px solid ${allOn?"var(--gold)":"var(--border)"}`,
                    }}>
                    {allOn ? "✓ Tous" : "Tous"}
                  </button>
                </div>
                {/* Chips jours */}
                <div className="flex flex-wrap gap-1.5">
                  {DAYS.map(d=>{
                    const on=(localAssign[d.id]||[]).includes(menu.id);
                    return (
                      <button key={d.id} onClick={()=>toggleDay(d.id,menu.id)}
                        className="px-3 py-1.5 rounded-xl text-xs font-black"
                        style={{
                          background: on ? "var(--gold)" : "var(--soft)",
                          color: on ? "#1a0f00" : "var(--muted)",
                          border: `1px solid ${on?"var(--gold)":"var(--border)"}`,
                          minWidth:40, textAlign:"center",
                        }}>
                        {DAY_SHORT[d.id]}
                      </button>
                    );
                  })}
                </div>
                {activeDays.length>0 && (
                  <p className="text-xs mt-1.5" style={{color:"var(--muted)"}}>
                    Programmé : {activeDays.map(d=>d.name).join(", ")}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── VUE GRILLE — tableau compact desktop ── */}
      {viewMode==="grille" && (
        <div className="rounded-xl overflow-hidden" style={{border:"1px solid var(--border)"}}>
          {/* Header jours */}
          <div className="grid items-center px-3 py-2"
            style={{gridTemplateColumns:"1fr repeat(7,32px)",background:"var(--soft)",gap:4}}>
            <span className="text-xs font-bold" style={{color:"var(--gold)"}}>Plat</span>
            {DAYS.map(d=>(
              <button key={d.id} onClick={()=>toggleAllMenus(d.id)}
                className="text-xs font-bold text-center rounded py-1"
                style={{color:"var(--muted)",background:"var(--bg)"}}>
                {DAY_SHORT[d.id]}
              </button>
            ))}
          </div>
          {/* Lignes plats */}
          {localLib.map((menu,i)=>(
            <div key={menu.id} className="grid items-center px-3 py-2"
              style={{
                gridTemplateColumns:"1fr repeat(7,32px)",gap:4,
                background: i%2===0 ? "var(--card)" : "var(--bg)",
                borderTop:"1px solid var(--border)",
              }}>
              {/* Nom du plat + toggle tous jours */}
              <div className="flex items-center gap-2 min-w-0">
                {menu.imageUrl && <img src={menu.imageUrl} alt="" className="w-7 h-7 rounded-md object-cover flex-shrink-0"/>}
                <span className="text-xs font-semibold truncate" style={{color:"var(--cream)"}}>{menu.label}</span>
                <button onClick={()=>toggleAllDays(menu.id)}
                  className="text-xs px-1.5 py-0.5 rounded flex-shrink-0"
                  style={{
                    background: DAYS.every(d=>(localAssign[d.id]||[]).includes(menu.id)) ? "var(--gold)" : "var(--soft)",
                    color: DAYS.every(d=>(localAssign[d.id]||[]).includes(menu.id)) ? "#1a0f00" : "var(--muted)",
                    fontSize:9
                  }}>
                  {DAYS.every(d=>(localAssign[d.id]||[]).includes(menu.id)) ? "✓ Tous" : "Tous"}
                </button>
              </div>
              {/* Cases à cocher par jour */}
              {DAYS.map(d=>{
                const checked=(localAssign[d.id]||[]).includes(menu.id);
                return (
                  <button key={d.id} onClick={()=>toggleDay(d.id,menu.id)}
                    className="w-7 h-7 rounded-md flex items-center justify-center mx-auto"
                    style={{
                      background: checked ? "var(--gold)" : "var(--soft)",
                      border: `2px solid ${checked ? "var(--gold)" : "var(--border)"}`,
                    }}>
                    {checked && <span className="text-xs font-black" style={{color:"#1a0f00"}}>✓</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* ── VUE PAR JOUR — accordion compact ── */}
      {viewMode==="grille-jour" && (
        <div className="space-y-2">
          {DAYS.map(day=>{
            const assigned=localAssign[day.id]||[];
            return (
              <div key={day.id} className="rounded-xl p-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
                <div className="flex items-center justify-between mb-2">
                  <p className="font-bold text-sm" style={{color:"var(--gold)"}}>{day.name}</p>
                  <div className="flex items-center gap-2">
                    <span className="text-xs" style={{color:"var(--muted)"}}>{assigned.length}/{localLib.length}</span>
                    <button onClick={()=>toggleAllMenus(day.id)}
                      className="text-xs px-2 py-1 rounded-lg font-bold"
                      style={{background:"var(--soft)",color:"var(--muted)"}}>
                      {localLib.every(m=>assigned.includes(m.id))?"Désélect.":"Tout"}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {localLib.map(menu=>{
                    const checked=assigned.includes(menu.id);
                    return (
                      <button key={menu.id} onClick={()=>toggleDay(day.id,menu.id)}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold"
                        style={{
                          background: checked ? "var(--gold)" : "var(--soft)",
                          color: checked ? "#1a0f00" : "var(--muted)",
                          border: `1px solid ${checked ? "var(--gold)" : "var(--border)"}`,
                        }}>
                        {checked?"✓ ":""}{menu.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── LIBRARY ───────────────────────────────────────────────────────────────

// ─── ONGLET APPARENCE ────────────────────────────────────────────────────────
function ApparenceTab({ appConfig, onSave }) {
  const [cfg, setCfg] = useState({ ...appConfig });
  const [saved, setSaved] = useState(false);

  const update = (key, val) => setCfg(prev => ({ ...prev, [key]: val }));

  const PRESETS = [
    "#c8920a","#e67e22","#e74c3c","#8e44ad","#2980b9",
    "#27ae60","#1a1a2e","#c0392b","#16213e","#0f3460",
  ];

  const handleSave = () => {
    onSave(cfg);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  const inputCls = "w-full rounded-xl px-4 py-3 text-sm outline-none";
  const inputSty = { background:"var(--soft)", border:"1px solid var(--border)", color:"var(--cream)" };

  return (
    <div className="space-y-6 pb-10">

      {/* ── COULEUR PRINCIPALE ── */}
      <div className="rounded-2xl p-5 space-y-4" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-black uppercase tracking-wider" style={{color:"var(--gold)"}}>🎨 Couleur principale</p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map(c => (
            <button key={c} onClick={() => update("couleur_principale", c)}
              className="w-9 h-9 rounded-full border-4 transition-all"
              style={{
                background: c,
                borderColor: cfg.couleur_principale === c ? "#fff" : "transparent",
                boxShadow: cfg.couleur_principale === c ? `0 0 0 2px ${c}` : "none",
              }}/>
          ))}
          <div className="flex items-center gap-2 ml-2">
            <input type="color" value={cfg.couleur_principale || "#c8920a"}
              onChange={e => update("couleur_principale", e.target.value)}
              className="w-9 h-9 rounded-full cursor-pointer border-0 p-0"
              style={{background:"none"}}/>
            <span className="text-xs font-mono" style={{color:"var(--muted)"}}>{cfg.couleur_principale}</span>
          </div>
        </div>
        <div className="rounded-xl px-4 py-3 text-sm font-bold text-center"
          style={{background: cfg.couleur_principale || "#c8920a", color:"#fff"}}>
          Aperçu de la couleur principale
        </div>
      </div>

      {/* ── BANNIÈRE ── */}
      <div className="rounded-2xl p-5 space-y-4" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <div className="flex items-center justify-between">
          <p className="text-xs font-black uppercase tracking-wider" style={{color:"var(--gold)"}}>🖼️ Image bannière</p>
          <button onClick={() => update("show_banner", !cfg.show_banner)}
            className="px-4 py-1.5 rounded-xl text-xs font-bold"
            style={{
              background: cfg.show_banner ? "#d1fae5" : "var(--soft)",
              color: cfg.show_banner ? "#065f46" : "var(--muted)",
              border: `1.5px solid ${cfg.show_banner ? "#059669" : "var(--border)"}`,
            }}>
            {cfg.show_banner ? "✅ Visible" : "🚫 Masquée"}
          </button>
        </div>
        {cfg.show_banner && (
          <div className="space-y-2">
            <input value={cfg.banner_url || ""} onChange={e => update("banner_url", e.target.value)}
              placeholder="URL de l'image (https://...)" className={inputCls} style={inputSty}/>
            {cfg.banner_url && (
              <div className="rounded-xl overflow-hidden h-28">
                <img src={cfg.banner_url} alt="bannière" className="w-full h-full object-cover"
                  onError={e => e.target.style.display="none"}/>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── MESSAGE D'ANNONCE ── */}
      <div className="rounded-2xl p-5 space-y-4" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <div className="flex items-center justify-between">
          <p className="text-xs font-black uppercase tracking-wider" style={{color:"var(--gold)"}}>📢 Message d'annonce</p>
          <button onClick={() => update("show_message", !cfg.show_message)}
            className="px-4 py-1.5 rounded-xl text-xs font-bold"
            style={{
              background: cfg.show_message ? "#d1fae5" : "var(--soft)",
              color: cfg.show_message ? "#065f46" : "var(--muted)",
              border: `1.5px solid ${cfg.show_message ? "#059669" : "var(--border)"}`,
            }}>
            {cfg.show_message ? "✅ Affiché" : "🚫 Masqué"}
          </button>
        </div>
        {cfg.show_message && (
          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold mb-1 block" style={{color:"var(--muted)"}}>Titre du message</label>
              <input value={cfg.message_titre || ""} onChange={e => update("message_titre", e.target.value)}
                placeholder="Ex: Un message de notre part" className={inputCls} style={inputSty}/>
            </div>
            <div>
              <label className="text-xs font-semibold mb-1 block" style={{color:"var(--muted)"}}>Contenu du message</label>
              <textarea value={cfg.message_texte || ""} onChange={e => update("message_texte", e.target.value)}
                placeholder="Tapez votre message ici…" rows={4}
                className={inputCls} style={{...inputSty, resize:"vertical"}}/>
            </div>
            <div className="rounded-xl px-5 py-4 relative overflow-hidden"
              style={{background:"linear-gradient(135deg,#1a3a2a,#2d6a4f)",border:"1px solid #2d6a4f"}}>
              <p className="font-black text-xs mb-1" style={{color:"#86efac"}}>{cfg.message_titre || "Titre"}</p>
              <p className="text-xs whitespace-pre-line" style={{color:"#d1fae5"}}>{cfg.message_texte || "…"}</p>
            </div>
          </div>
        )}
      </div>

      <button onClick={handleSave}
        className="w-full py-4 rounded-2xl font-black text-base"
        style={{background:"var(--gold)",color:"#fff"}}>
        {saved ? "✅ Apparence sauvegardée !" : "💾 Enregistrer l'apparence"}
      </button>
    </div>
  );
}

// ─── ONGLET HORAIRES ─────────────────────────────────────────────────────────
function HorairesTab({ horaires, onSave }) {
  const [fm, setFm]   = useState(horaires?.fermeture_matin  || "09:30");
  const [od, setOd]   = useState(horaires?.ouverture_demain || "13:00");
  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    onSave({ fermeture_matin: fm, ouverture_demain: od });
    setSaved(true);
    setTimeout(()=>setSaved(false), 2500);
  };

  const inpStyle = "w-full rounded-xl px-4 py-3 text-sm outline-none font-mono text-center text-2xl font-black";
  const inpCss   = {background:"var(--card)",border:"1px solid var(--border)",color:"var(--cream)"};

  return (
    <div className="space-y-5 max-w-sm mx-auto pt-2">
      <p className="text-xs text-center" style={{color:"var(--muted)"}}>
        Ces horaires contrôlent quand les clients peuvent commander.<br/>
        Format 24h — ex: 09:30 · 13:00
      </p>

      {/* Schéma visuel */}
      <div className="rounded-2xl p-4 space-y-2" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-bold uppercase tracking-wider text-center" style={{color:"var(--gold)"}}>
          Fonctionnement
        </p>
        <div className="space-y-2 text-xs" style={{color:"var(--muted)"}}>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-green-400 flex-shrink-0"/>
            <span>Minuit → <strong style={{color:"var(--cream)"}}>{fm}</strong> : Commandes Aujourd'hui ouvertes ✅</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-gray-500 flex-shrink-0"/>
            <span><strong style={{color:"var(--cream)"}}>{fm}</strong> → <strong style={{color:"var(--cream)"}}>{od}</strong> : Créneau fermé 🔒</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 flex-shrink-0"/>
            <span><strong style={{color:"var(--cream)"}}>{od}</strong> → Minuit : Commandes Demain ouvertes 🛵</span>
          </div>
        </div>
      </div>

      {/* Fermeture matin */}
      <div className="rounded-2xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <div>
          <p className="text-sm font-bold" style={{color:"var(--cream)"}}>🔒 Fermeture commandes du jour</p>
          <p className="text-xs" style={{color:"var(--muted)"}}>Les commandes d'aujourd'hui s'arrêtent à cette heure.</p>
        </div>
        <input type="time" value={fm} onChange={e=>setFm(e.target.value)}
          className={inpStyle} style={inpCss}/>
        <div className="flex flex-wrap gap-2">
          {["08:00","08:30","09:00","09:30","10:00","10:30"].map(h=>(
            <button key={h} onClick={()=>setFm(h)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold"
              style={{
                background: fm===h ? "var(--gold)" : "var(--soft)",
                color: fm===h ? "#1a0f00" : "var(--muted)",
                border:`1px solid ${fm===h?"var(--gold)":"var(--border)"}`,
              }}>
              {h}
            </button>
          ))}
        </div>
      </div>

      {/* Ouverture demain */}
      <div className="rounded-2xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <div>
          <p className="text-sm font-bold" style={{color:"var(--cream)"}}>🛵 Ouverture commandes de demain</p>
          <p className="text-xs" style={{color:"var(--muted)"}}>Les commandes pour le lendemain s'ouvrent à cette heure.</p>
        </div>
        <input type="time" value={od} onChange={e=>setOd(e.target.value)}
          className={inpStyle} style={inpCss}/>
        <div className="flex flex-wrap gap-2">
          {["11:00","11:30","12:00","12:30","13:00","13:30","14:00"].map(h=>(
            <button key={h} onClick={()=>setOd(h)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold"
              style={{
                background: od===h ? "var(--accent)" : "var(--soft)",
                color: od===h ? "#fff" : "var(--muted)",
                border:`1px solid ${od===h?"var(--accent)":"var(--border)"}`,
              }}>
              {h}
            </button>
          ))}
        </div>
      </div>

      {/* Bouton sauvegarder */}
      <button onClick={handleSave}
        className="w-full py-4 rounded-2xl font-black text-sm"
        style={{
          background: saved ? "var(--accent)" : "var(--gold)",
          color: "#1a0f00",
          boxShadow: "0 4px 16px rgba(212,160,23,.3)",
        }}>
        {saved ? "✅ Horaires sauvegardés !" : "💾 Enregistrer les horaires"}
      </button>

      {saved && (
        <p className="text-xs text-center" style={{color:"var(--muted)"}}>
          Les nouveaux horaires sont actifs immédiatement pour tous les clients.
        </p>
      )}
    </div>
  );
}

function LibraryTab({ localLib, setLocalLib }) {
  const [editing, setEditing] = useState(null);
  const blank = ()=>({id:uid(),label:"",proteins:[],hasSides:false,sides:[],imageUrl:null,price:2000,price2:0});
  const save = (dish)=>{setLocalLib(editing==="new"?[...localLib,dish]:localLib.map(m=>m.id===dish.id?dish:m));setEditing(null);};
  const del  = (id) =>{if(window.confirm("Supprimer ce plat ?")) setLocalLib(localLib.filter(m=>m.id!==id));};

  if (editing!==null) {
    const initial = editing==="new" ? blank() : localLib.find(m=>m.id===editing);
    return <DishEditor initial={initial} onSave={save} onCancel={()=>setEditing(null)}/>;
  }
  return (
    <div className="space-y-3">
      <button onClick={()=>setEditing("new")} className="w-full py-3 rounded-xl font-bold text-sm" style={{background:"var(--gold)",color:"#1a0f00"}}>+ Nouveau plat</button>
      {localLib.length===0&&<p className="text-center text-gray-500 py-8">Aucun plat. Créez-en un !</p>}
      {localLib.map(menu=>(
        <div key={menu.id} className="rounded-xl overflow-hidden flex items-center gap-3 pr-4" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
          {menu.imageUrl?<img src={menu.imageUrl} alt="" className="w-16 h-16 object-cover flex-shrink-0"/>
            :<div className="w-16 h-16 flex-shrink-0 flex items-center justify-center text-2xl" style={{background:"var(--bg)"}}>🍽️</div>}
          <div className="flex-1 min-w-0">
            <p className="font-bold text-sm truncate" style={{color:"var(--cream)"}}>{menu.label}</p>
            <p className="text-xs text-gray-500 truncate">{menu.proteins?.join(", ")}</p>
            {menu.hasSides&&<p className="text-xs truncate" style={{color:"var(--accent)"}}>+ {menu.sides?.join(", ")}</p>}
          </div>
          <div className="flex gap-3 flex-shrink-0">
            <button onClick={()=>setEditing(menu.id)} className="text-xs text-blue-400">Éditer</button>
            <button onClick={()=>del(menu.id)} className="text-xs text-red-500">✕</button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── TAG INPUT — saisie item par item (Enter ou virgule pour valider) ───────
function TagInput({ label, items, onChange, placeholder, color="gold" }) {
  const [input, setInput] = useState("");
  const inputRef = useRef();
  const colorMap = { gold:"var(--gold)", accent:"var(--accent)" };
  const bg       = colorMap[color] || "var(--gold)";

  const addItem = (raw) => {
    // Sépare sur virgule pour permettre coller plusieurs valeurs d'un coup
    const parts = raw.split(",").map(s=>s.trim()).filter(Boolean);
    const dedup = [...new Set([...items, ...parts])];
    if (dedup.length !== items.length) onChange(dedup);
    setInput("");
  };

  const handleKey = (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      if (input.trim()) addItem(input);
    } else if (e.key === "Backspace" && input === "" && items.length > 0) {
      onChange(items.slice(0, -1));
    }
  };

  const handleBlur = () => { if (input.trim()) addItem(input); };

  const handleChange = (e) => {
    const val = e.target.value;
    // Si l'utilisateur colle du texte avec virgule, on découpe immédiatement
    if (val.includes(",")) { addItem(val); }
    else setInput(val);
  };

  return (
    <div>
      <label className="text-xs text-gray-400 mb-1 block">{label}</label>
      <div className="rounded-xl px-3 py-2 min-h-[44px] flex flex-wrap gap-1.5 items-center cursor-text"
        style={{background:"var(--bg)",border:"1px solid var(--border)"}}
        onClick={()=>inputRef.current?.focus()}>
        {items.map((item,i)=>(
          <span key={i} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold"
            style={{background:`${bg}22`,border:`1px solid ${bg}55`,color:bg}}>
            {item}
            <button type="button" onClick={e=>{e.stopPropagation();onChange(items.filter((_,j)=>j!==i));}}
              className="ml-0.5 opacity-60 hover:opacity-100 font-black leading-none"
              style={{color:bg,fontSize:"11px"}}>✕</button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={input}
          onChange={handleChange}
          onKeyDown={handleKey}
          onBlur={handleBlur}
          placeholder={items.length===0 ? placeholder : "Ajouter…"}
          className="flex-1 min-w-[100px] bg-transparent outline-none text-sm"
          style={{color:"var(--cream)"}}/>
      </div>
      <p className="text-xs text-gray-600 mt-1">↵ Entrée ou virgule pour valider chaque élément</p>
    </div>
  );
}

// ── DISH EDITOR ───────────────────────────────────────────────────────────
function DishEditor({ initial, onSave, onCancel }) {
  const [dish, setDish]    = useState({...initial, price: initial.price ?? 2000, price2: initial.price2 ?? 0});
  const [uploading, setUp] = useState(false);
  const [pct, setPct]      = useState(0);
  const fileRef = useRef();
  const set = (k,v)=>setDish(d=>({...d,[k]:v}));

  const handleImage = async (e) => {
    const file=e.target.files?.[0]; if(!file) return;
    setUp(true);
    try {
      const url = await uploadImage(file, `${dish.id}_${Date.now()}_${file.name}`);
      set("imageUrl", url);
    } catch(err){ alert("Erreur upload : "+err.message); }
    finally{ setUp(false); setPct(0); }
  };

  const valid = dish.label.trim().length>0 && dish.proteins.length>0;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 mb-2">
        <button onClick={onCancel} className="text-xs text-gray-500 hover:text-gray-300">← Retour</button>
        <h3 className="font-bold text-sm" style={{color:"var(--cream)"}}>{initial.label?`Éditer : ${initial.label}`:"Nouveau plat"}</h3>
      </div>
      <div>
        <label className="text-xs text-gray-400 mb-2 block">Photo du plat</label>
        <div className="relative rounded-xl overflow-hidden cursor-pointer" style={{height:180,background:"var(--card)",border:"1px dashed var(--border)"}}
          onClick={()=>!uploading&&fileRef.current.click()}>
          {dish.imageUrl
            ? <><img src={dish.imageUrl} alt="" className="w-full h-full object-cover"/>
                <div className="absolute inset-0 flex items-center justify-center opacity-0 hover:opacity-100 transition" style={{background:"rgba(0,0,0,.55)"}}>
                  <span className="text-sm text-white font-semibold">Changer la photo</span>
                </div></>
            : <div className="flex flex-col items-center justify-center h-full gap-2">
                <span className="text-4xl">{uploading?"⏳":"📷"}</span>
                <span className="text-xs text-gray-500">{uploading?`Upload… ${pct}%`:"Appuyer pour choisir une photo"}</span>
              </div>}
          {uploading&&<div className="absolute bottom-0 left-0 h-1" style={{width:`${pct}%`,background:"var(--gold)"}}/>}
        </div>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleImage}/>
        {dish.imageUrl&&!uploading&&<button onClick={()=>set("imageUrl",null)} className="text-xs text-red-500 mt-1">Supprimer la photo</button>}
      </div>
      <div>
        <label className="text-xs text-gray-400 mb-1 block">Nom du plat *</label>
        <input value={dish.label} onChange={e=>set("label",e.target.value)} placeholder="Ex: Sauce arachide"
          className="w-full rounded-xl px-3 py-2.5 text-sm outline-none"
          style={{background:"var(--bg)",border:"1px solid var(--border)",color:"var(--cream)"}}/>
      </div>
      <div>
        <label className="text-xs text-gray-400 mb-1 block">Prix 1 — Tarif standard (FCFA)</label>
        <div className="flex gap-2 flex-wrap">
          {[2000,2500,3000,3500,4000,5000].map(p=>(
            <button key={p} type="button" onClick={()=>set("price",p)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold transition"
              style={{
                background:dish.price===p?"var(--gold)":"var(--bg)",
                color:dish.price===p?"#1a0f00":"var(--muted)",
                border:`1px solid ${dish.price===p?"var(--gold)":"var(--border)"}`
              }}>
              {formatPrice(p)}
            </button>
          ))}
        </div>
        <input type="number" min="0" step="100" value={dish.price||0} onChange={e=>set("price",Number(e.target.value))}
          placeholder="Autre montant…"
          className="mt-2 w-full rounded-xl px-3 py-2 text-sm outline-none"
          style={{background:"var(--bg)",border:"1px solid var(--border)",color:"var(--cream)"}}/>
      </div>
      <div>
        <label className="text-xs text-gray-400 mb-1 block">
          Prix 2 — Tarif alternatif (FCFA) <span className="text-gray-500 font-normal">— optionnel, laissez 0 pour désactiver</span>
        </label>
        <div className="flex gap-2 flex-wrap">
          {[0,2000,2500,3000,3500,4000,5000].map(p=>(
            <button key={p} type="button" onClick={()=>set("price2",p)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold transition"
              style={{
                background:dish.price2===p?"var(--accent)":"var(--bg)",
                color:dish.price2===p?"#fff":"var(--muted)",
                border:`1px solid ${dish.price2===p?"var(--accent)":"var(--border)"}`
              }}>
              {p===0?"Aucun":formatPrice(p)}
            </button>
          ))}
        </div>
        {dish.price2 > 0 && (
          <p className="text-xs mt-1" style={{color:"var(--muted)"}}>
            Le client cash verra deux options : <strong style={{color:"var(--gold)"}}>{formatPrice(dish.price)}</strong> et <strong style={{color:"var(--accent)"}}>{formatPrice(dish.price2)}</strong>
          </p>
        )}
      </div>
      <TagInput
        label="Protéines * (viandes / poissons proposés)"
        items={dish.proteins}
        onChange={v=>set("proteins",v)}
        placeholder="Ex: Poulet, Poisson entier, Bœuf haché…"
        color="gold"
      />
      <div className="flex items-center gap-3">
        <label className="text-xs text-gray-400">Avec accompagnement ?</label>
        <button type="button" onClick={()=>set("hasSides",!dish.hasSides)}
          className="px-3 py-1.5 rounded-lg text-xs font-bold transition"
          style={{background:dish.hasSides?"var(--accent)":"var(--bg)",color:dish.hasSides?"#fff":"var(--muted)",border:`1px solid ${dish.hasSides?"var(--accent)":"var(--border)"}`}}>
          {dish.hasSides?"✅ Oui":"❌ Non"}
        </button>
      </div>
      {dish.hasSides && (
        <TagInput
          label="Accompagnements"
          items={dish.sides||[]}
          onChange={v=>set("sides",v)}
          placeholder="Ex: Riz blanc, Foutou banane, Attiéké…"
          color="accent"
        />
      )}

      <button onClick={()=>valid&&onSave(dish)} disabled={!valid||uploading}
        className="w-full py-3 rounded-xl font-black text-sm disabled:opacity-40"
        style={{background:"var(--gold)",color:"#1a0f00"}}>
        💾 Enregistrer ce plat
      </button>
    </div>
  );
}

// ── SERVICES ──────────────────────────────────────────────────────────────
function ServicesTab({ localSvc, setLocalSvc }) {
  const [editingSvc, setEditingSvc] = useState(null);

  const blankSvc = () => ({ id: uid(), name: "", locations: [] });

  const saveSvc = async (svc) => {
    try { await upsertService(svc); } catch(e) { alert("Erreur : " + e.message); return; }
    setLocalSvc(editingSvc === "new"
      ? [...localSvc, svc]
      : localSvc.map(s => s.id === svc.id ? svc : s)
    );
    setEditingSvc(null);
  };

  const delSvc = async (id) => {
    if (!window.confirm("Supprimer ce service ?")) return;
    try { await deleteService(id); } catch(e) { alert("Erreur : " + e.message); return; }
    setLocalSvc(localSvc.filter(s => s.id !== id));
  };

  if (editingSvc !== null) {
    const initial = editingSvc === "new" ? blankSvc() : localSvc.find(s => s.id === editingSvc);
    return <ServiceEditor initial={initial} onSave={saveSvc} onCancel={()=>setEditingSvc(null)}/>;
  }

  return (
    <div className="space-y-4">
      <button onClick={()=>setEditingSvc("new")}
        className="w-full py-3 rounded-xl font-bold text-sm"
        style={{background:"var(--gold)",color:"#fff"}}>
        + Nouveau service partenaire
      </button>
      {localSvc.length === 0 && (
        <p className="text-center py-8" style={{color:"var(--muted)"}}>Aucun service configuré.</p>
      )}
      {localSvc.map(s => (
        <div key={s.id} className="rounded-xl p-4 space-y-1"
          style={{background:"var(--card)",border:"1px solid var(--border)",boxShadow:"var(--shadow)"}}>
          <div className="flex items-start justify-between">
            <div>
              <p className="font-bold text-sm" style={{color:"var(--cream)"}}>{s.name}</p>
              {s.code && (
                <div className="inline-flex items-center gap-1.5 mt-0.5 mb-1 px-2 py-0.5 rounded-lg"
                  style={{background:"var(--soft)",border:"1px solid var(--gold)"}}>
                  <span className="text-xs font-black font-mono tracking-widest" style={{color:"var(--gold)"}}>🔑 {s.code}</span>
                </div>
              )}
              <div className="flex flex-wrap gap-1 mt-1">
                {(s.locations||[]).length > 0
                  ? <span className="text-xs" style={{color:"var(--accent)"}}>
                      📍 {(s.locations||[]).length} lieu{(s.locations||[]).length > 1 ? "x" : ""} de livraison
                    </span>
                  : s.address && <span className="text-xs" style={{color:"var(--accent)"}}>📍 {s.address}</span>
                }
                <span className="text-xs px-2 py-0.5 rounded-full font-semibold"
                  style={{
                    background: (s.paymentMode||"offert")==="cash" ? "#fff3e0" : "#e8f5e9",
                    color: (s.paymentMode||"offert")==="cash" ? "var(--amber)" : "var(--accent)",
                  }}>
                  {(s.paymentMode||"offert")==="cash" ? "💵 Cash" : "🎁 Offert"}
                </span>
                {s.unitPrice > 0 && (
                  <span className="text-xs px-2 py-0.5 rounded-full font-semibold"
                    style={{background:"var(--soft)",color:"var(--gold)"}}>
                    {new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(s.unitPrice)} / repas
                  </span>
                )}
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={()=>setEditingSvc(s.id)}
                className="text-xs px-2 py-1 rounded-lg"
                style={{background:"var(--soft)",color:"var(--gold)"}}>Éditer</button>
              <button onClick={()=>delSvc(s.id)}
                className="text-xs px-2 py-1 rounded-lg"
                style={{background:"var(--soft)",color:"#ef4444"}}>✕</button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ServiceEditor({ initial, onSave, onCancel }) {
  const [svc, setSvc] = useState({
    ...initial,
    code:            initial.code            || generateServiceCode(),
    locations:       [...(initial.locations   || [])],
    paymentMode:     initial.paymentMode      || "offert",
    requireMatricule: initial.requireMatricule !== false,
    unitPrice:       initial.unitPrice        || 0,
    employees:       [...(initial.employees   || [])],
    deliveryTime:    initial.deliveryTime    || "",
    billing_contact: initial.billing_contact  || "",
    billing_email:   initial.billing_email    || "",
    billing_address: initial.billing_address  || "",
    billing_phone:   initial.billing_phone    || "",
    billing_ref:     initial.billing_ref      || "",
  });
  const [newLoc, setNewLoc]   = useState("");
  const [copyMsg, setCopyMsg] = useState("");
  const set = (k, v) => setSvc(s => ({...s, [k]: v}));
  const valid = svc.name.trim().length > 0;

  const addLocation = () => {
    if (!newLoc.trim()) return;
    set("locations", [...svc.locations, newLoc.trim()]);
    setNewLoc("");
  };
  const removeLocation = (i) => set("locations", svc.locations.filter((_,j) => j !== i));

  // ── CSV template download ──
  const downloadTemplate = () => {
    const header = "Nom;Prenom;Matricule;Contact";
    const sample  = "KOUASSI;Jean;1073;0700000000";
    const blob = new Blob([header + "\n" + sample], {type:"text/csv"});
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a"); a.href=url; a.download="template_employes.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  // ── CSV import ──
  const handleCSV = (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const lines = (ev.target.result||"").split("\n").filter(Boolean);
      const header = lines[0].toLowerCase().replace(/\s/g,"");
      const cols = header.split(/[;,]/);
      const iNom = cols.findIndex(c=>c.includes("nom"));
      const iPrenom = cols.findIndex(c=>c.includes("prenom")||c.includes("prénom"));
      const iMat = cols.findIndex(c=>c.includes("matricule"));
      const iCont = cols.findIndex(c=>c.includes("contact")||c.includes("phone")||c.includes("tel"));
      const parsed = lines.slice(1).map(row => {
        const cells = row.split(/[;,]/);
        return {
          nom:       (cells[iNom]   ||"").trim(),
          prenom:    (cells[iPrenom]||"").trim(),
          matricule: (cells[iMat]   ||"").trim(),
          contact:   (cells[iCont]  ||"").trim(),
        };
      }).filter(r=>r.matricule);
      set("employees", [...svc.employees, ...parsed.filter(r=>!svc.employees.find(e=>e.matricule===r.matricule))]);
    };
    reader.readAsText(file, "UTF-8");
    e.target.value = "";
  };

  // ── Registration link ──
  const regLink = `${window.location.origin}${window.location.pathname}?service=${svc.id}&code=${svc.code}&register=1`;
  const copyLink = () => {
    navigator.clipboard.writeText(regLink).then(()=>{ setCopyMsg("✅ Lien copié !"); setTimeout(()=>setCopyMsg(""),2000); });
  };

  const sty = {background:"var(--soft)",border:"1px solid var(--border)",color:"var(--cream)"};

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button onClick={onCancel} className="text-xs" style={{color:"var(--muted)"}}>← Retour</button>
        <h3 className="font-bold text-sm" style={{color:"var(--cream)"}}>
          {initial.name ? `Éditer : ${initial.name}` : "Nouveau service"}
        </h3>
      </div>

      {/* Nom */}
      <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <input value={svc.name} onChange={e=>set("name",e.target.value.slice(0,80))}
          placeholder="Nom du service *"
          className="w-full rounded-xl px-3 py-2.5 text-sm outline-none" style={sty}/>
      </div>

      {/* Code service (lecture seule) */}
      <div className="rounded-xl p-4 space-y-2" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>🔑 Code du service</p>
        <p className="text-xs" style={{color:"var(--muted)"}}>Ce code est généré automatiquement. Partagez-le avec votre service pour qu'il puisse commander.</p>
        <div className="flex items-center gap-3 rounded-xl px-4 py-3" style={{background:"var(--soft)",border:"2px solid var(--gold)"}}>
          <p className="font-black text-xl tracking-widest font-mono flex-1" style={{color:"var(--gold)"}}>{svc.code}</p>
          <button onClick={()=>{ navigator.clipboard.writeText(svc.code).then(()=>{ setCopyMsg("Code copié !"); setTimeout(()=>setCopyMsg(""),2000); }); }}
            className="text-xs px-3 py-1.5 rounded-lg font-bold" style={{background:"var(--gold)",color:"#fff"}}>
            Copier
          </button>
        </div>
        {copyMsg && <p className="text-xs font-semibold" style={{color:"var(--accent)"}}>{copyMsg}</p>}
      </div>

      {/* Mode de paiement */}
      <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>💳 Mode de paiement</p>
        <div className="grid grid-cols-2 gap-3">
          <button onClick={()=>set("paymentMode","offert")} className="rounded-xl p-3 text-center"
            style={{background:svc.paymentMode==="offert"?"#e8f5e9":"var(--soft)",border:`2px solid ${svc.paymentMode==="offert"?"var(--accent)":"var(--border)"}`}}>
            <p className="text-xl mb-1">🎁</p>
            <p className="font-bold text-xs" style={{color:svc.paymentMode==="offert"?"var(--accent)":"var(--cream)"}}>Offert par le service</p>
            <p className="text-xs mt-0.5" style={{color:"var(--muted)"}}>Facturé en fin de mois</p>
          </button>
          <button onClick={()=>set("paymentMode","cash")} className="rounded-xl p-3 text-center"
            style={{background:svc.paymentMode==="cash"?"#fff3e0":"var(--soft)",border:`2px solid ${svc.paymentMode==="cash"?"var(--amber)":"var(--border)"}`}}>
            <p className="text-xl mb-1">💵</p>
            <p className="font-bold text-xs" style={{color:svc.paymentMode==="cash"?"var(--amber)":"var(--cream)"}}>Cash à la livraison</p>
            <p className="text-xs mt-0.5" style={{color:"var(--muted)"}}>Le client paie directement</p>
          </button>
        </div>
      </div>

      {/* Options */}
      <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>⚙️ Options</p>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold" style={{color:"var(--cream)"}}>Matricule obligatoire</p>
            <p className="text-xs" style={{color:"var(--muted)"}}>Exige le matricule à la commande</p>
          </div>
          <button onClick={()=>set("requireMatricule", !svc.requireMatricule)}
            className="px-3 py-1.5 rounded-xl text-xs font-bold flex-shrink-0"
            style={{background:svc.requireMatricule?"var(--accent)":"var(--soft)",color:svc.requireMatricule?"#fff":"var(--muted)",border:`1px solid ${svc.requireMatricule?"var(--accent)":"var(--border)"}`}}>
            {svc.requireMatricule ? "✅ Oui" : "❌ Non"}
          </button>
        </div>
        <div>
          <p className="text-sm font-semibold mb-1" style={{color:"var(--cream)"}}>Prix par repas</p>
          <div className="flex gap-2 flex-wrap">
            {[0,1500,2000,2500,3000,3500].map(p=>(
              <button key={p} onClick={()=>set("unitPrice",p)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold"
                style={{background:svc.unitPrice===p?"var(--gold)":"var(--soft)",color:svc.unitPrice===p?"#fff":"var(--muted)",border:`1px solid ${svc.unitPrice===p?"var(--gold)":"var(--border)"}`}}>
                {p===0?"Libre":new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(p)}
              </button>
            ))}
          </div>
          {svc.unitPrice === 0 && (
            <input type="number" min="0" step="100" placeholder="Autre montant (FCFA)"
              className="mt-2 w-full rounded-xl px-3 py-2 text-sm outline-none" style={sty}
              onChange={e=>set("unitPrice",Number(e.target.value))}/>
          )}
        </div>
      </div>

      {/* Lieux de livraison */}
      <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>📍 Lieux de livraison</p>
        <div className="flex gap-2">
          <input value={newLoc} onChange={e=>setNewLoc(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addLocation()}
            placeholder="Ex: Plateau — Immeuble Siraka, 2e étage"
            className="flex-1 rounded-xl px-3 py-2 text-sm outline-none" style={sty}/>
          <button onClick={addLocation} className="px-4 py-2 rounded-xl text-sm font-bold flex-shrink-0" style={{background:"var(--gold)",color:"#fff"}}>+</button>
        </div>
        {svc.locations.length === 0
          ? <p className="text-xs italic text-center py-2" style={{color:"var(--muted)"}}>Aucun lieu ajouté.</p>
          : <div className="space-y-2">
              {svc.locations.map((loc,i) => (
                <div key={i} className="flex items-center gap-2 rounded-xl px-3 py-2" style={{background:"var(--soft)",border:"1px solid var(--border)"}}>
                  <span className="text-sm flex-1" style={{color:"var(--cream)"}}>📍 {loc}</span>
                  <button onClick={()=>removeLocation(i)} className="text-xs flex-shrink-0" style={{color:"#ef4444"}}>✕</button>
                </div>
              ))}
            </div>
        }
      </div>

      {/* Employés */}
      <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>👥 Employés autorisés</p>
        <p className="text-xs" style={{color:"var(--muted)"}}>
          Importez la liste des employés via Excel/CSV. Seuls les matricules présents ici pourront commander avec le code du service.
        </p>
        <div className="flex gap-2">
          <button onClick={downloadTemplate}
            className="flex-1 py-2.5 rounded-xl text-xs font-bold"
            style={{background:"var(--soft)",color:"var(--gold)",border:"1px solid var(--gold)"}}>
            📥 Télécharger modèle CSV
          </button>
          <label className="flex-1 py-2.5 rounded-xl text-xs font-bold text-center cursor-pointer"
            style={{background:"var(--accent)",color:"#fff"}}>
            📤 Importer CSV
            <input type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleCSV}/>
          </label>
        </div>
        {svc.employees.length > 0 && (
          <div>
            <p className="text-xs font-semibold mb-1" style={{color:"var(--muted)"}}>
              {svc.employees.length} employé{svc.employees.length>1?"s":""} enregistré{svc.employees.length>1?"s":""}
            </p>
            <div className="max-h-40 overflow-y-auto space-y-1">
              {svc.employees.map((e,i)=>(
                <div key={i} className="flex items-center gap-2 rounded-lg px-3 py-1.5" style={{background:"var(--soft)"}}>
                  <span className="text-xs font-mono font-bold" style={{color:"var(--gold)"}}>{e.matricule}</span>
                  <span className="text-xs flex-1" style={{color:"var(--cream)"}}>{e.nom} {e.prenom}</span>
                  <button onClick={()=>set("employees",svc.employees.filter((_,j)=>j!==i))} className="text-xs" style={{color:"#ef4444"}}>✕</button>
                </div>
              ))}
            </div>
            <button onClick={()=>set("employees",[])} className="text-xs mt-2 px-2 py-1 rounded-lg" style={{background:"var(--soft)",color:"#ef4444"}}>
              🗑️ Vider la liste
            </button>
          </div>
        )}

        {/* Lien d'enregistrement */}
        <div className="pt-2 border-t" style={{borderColor:"var(--border)"}}>
          <p className="text-xs font-bold mb-1" style={{color:"var(--muted)"}}>🔗 Lien d'enregistrement</p>
          <p className="text-xs mb-2" style={{color:"var(--muted)"}}>Envoyez ce lien à vos employés pour qu'ils s'enregistrent eux-mêmes.</p>
          <div className="flex gap-2">
            <input readOnly value={regLink} className="flex-1 rounded-xl px-3 py-2 text-xs outline-none font-mono" style={sty}/>
            <button onClick={copyLink} className="px-3 py-2 rounded-xl text-xs font-bold flex-shrink-0" style={{background:"var(--gold)",color:"#fff"}}>
              Copier
            </button>
          </div>
        </div>
      </div>

      {/* Heure de livraison */}
      <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>🕐 Heure de livraison</p>
        <p className="text-xs" style={{color:"var(--muted)"}}>
          Heure à laquelle les repas sont livrés. Les commandes seront automatiquement marquées "Livré" 1 min après.
        </p>
        <input type="time" value={svc.deliveryTime} onChange={e=>set("deliveryTime",e.target.value)}
          className="w-full rounded-xl px-4 py-3 text-base font-bold outline-none" style={sty}/>
        {svc.deliveryTime && (
          <p className="text-xs font-semibold" style={{color:"var(--accent)"}}>
            ✅ Livraison prévue à {svc.deliveryTime} — marqué livré à {(()=>{
              const [h,m]=svc.deliveryTime.split(":").map(Number);
              return `${String(h).padStart(2,"0")}:${String(m+1).padStart(2,"0")}`;
            })()}
          </p>
        )}
      </div>

      {/* Facturation */}
      <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>📋 Facturation</p>
        {[
          {key:"billing_contact", label:"Contact / Responsable", placeholder:"Ex: M. Kouassi Jean"},
          {key:"billing_email",   label:"Email",                 placeholder:"Ex: compta@service.ci"},
          {key:"billing_phone",   label:"Téléphone",             placeholder:"Ex: 07 00 00 00 00"},
          {key:"billing_address", label:"Adresse postale",       placeholder:"Ex: Plateau, Abidjan"},
          {key:"billing_ref",     label:"Référence interne",     placeholder:"Ex: REF-2024-001"},
        ].map(f=>(
          <div key={f.key}>
            <p className="text-xs font-semibold mb-1" style={{color:"var(--muted)"}}>{f.label}</p>
            <input value={svc[f.key]||""} onChange={e=>set(f.key,e.target.value.slice(0,100))}
              placeholder={f.placeholder}
              className="w-full rounded-xl px-3 py-2 text-sm outline-none" style={sty}/>
          </div>
        ))}
      </div>

      <button onClick={()=>valid&&onSave(svc)} disabled={!valid}
        className="w-full py-3 rounded-xl font-black text-sm disabled:opacity-40"
        style={{background:"var(--gold)",color:"#fff"}}>
        💾 Enregistrer ce service
      </button>
    </div>
  );
}


// ══════════════════════════════════════════════════════════════════════
// FONCTIONS PDF CAISSE
// ══════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════════
function printPOSTicket(items, total, payMode, storeName) {
  const fmtXOF = v => new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(v);
  const now = new Date();
  const dateStr = now.toLocaleDateString("fr-FR");
  const timeStr = now.toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"});
  const rows = items.map(it=>`<tr><td style="padding:2px 0">${it.label}${it.variant?" ("+it.variant+")":""}</td><td style="text-align:right;padding:2px 0">${it.qty}x</td><td style="text-align:right;padding:2px 0 2px 8px">${fmtXOF(it.price*it.qty)}</td></tr>`).join("");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{margin:0;size:80mm auto}*{font-family:'Courier New',monospace;font-size:11px;margin:0;padding:0}body{width:72mm;padding:4mm;background:#fff;color:#000}.center{text-align:center}.big{font-size:14px;font-weight:900}.sep{border-top:1px dashed #000;margin:6px 0}table{width:100%}.total-row td{font-weight:900;font-size:13px;border-top:1px solid #000;padding-top:4px}</style></head><body><div class="center"><div class="big">${storeName}</div><div>Ticket de caisse</div><div>${dateStr} ${timeStr}</div></div><div class="sep"></div><table><tbody>${rows}</tbody><tr class="total-row"><td colspan="2">TOTAL</td><td style="text-align:right">${fmtXOF(total)}</td></tr></table><div class="sep"></div><div class="center"><div>Mode: ${payMode}</div><div style="margin-top:6px">Merci et bon app&#233;tit ! &#9749;</div></div><div style="height:10mm"></div></body></html>`;
  const w = window.open("","_blank","width=400,height=600");
  if (!w) { alert("Autorisez les popups pour imprimer."); return; }
  w.document.write(html); w.document.close(); w.focus();
  setTimeout(()=>w.print(), 400);
}

// ══════════════════════════════════════════════════════════════════════
// PDF FACTURE SERVICE
// ══════════════════════════════════════════════════════════════════════
function printServiceInvoicePDF(service, orders, filterDate) {
  const list = orders.filter(o => o.service_id===service.id && !o.is_paid && o.status!=="cancelled" && (filterDate ? o.date===filterDate : true));
  const fmtDate = new Date().toLocaleDateString("fr-FR");
  const rows = list.map((o,i)=>`<tr style="background:${i%2===0?"#fff":"#f8f8f8"}"><td>${i+1}</td><td>${o.date||"—"}</td><td>${o.time||"—"}</td><td><strong>${o.client_name}</strong></td><td>${o.phone||"—"}</td><td>${o.member_code||"—"}</td><td>${o.dish}${o.protein?" · "+o.protein:""}${o.side?" · "+o.side:""}</td><td>${o.delivery_location||"—"}</td></tr>`).join("");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Facture ${service.name}</title><style>body{font-family:'Georgia',serif;margin:0;padding:24px;color:#1a1a1a;font-size:12px}.header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #c8920a;padding-bottom:16px;margin-bottom:20px}.title{font-size:24px;font-weight:900;color:#c8920a;letter-spacing:2px}.stat{display:inline-block;background:#f5e6c8;border:1px solid #c8920a;border-radius:8px;padding:10px 20px;margin:16px 0;text-align:center}.stat .num{font-size:32px;font-weight:900;color:#c8920a}.stat .lbl{font-size:11px;color:#666}table{width:100%;border-collapse:collapse;margin-top:12px}th{background:#1a1410;color:#f5e6c8;padding:8px;text-align:left;font-size:10px;text-transform:uppercase}td{padding:7px 8px;border-bottom:1px solid #eee;font-size:11px}.footer{text-align:center;margin-top:24px;font-size:10px;color:#aaa;border-top:1px solid #eee;padding-top:10px}.note{background:#fef9ec;border:1px solid #c8920a;border-radius:6px;padding:10px;margin-top:16px;font-size:11px;color:#92400e}</style></head><body><div class="header"><div><div class="title">CHEZ ALIEFÊ</div><div style="font-size:12px;color:#666">Facture de prestation — Service partenaire</div></div><div style="font-size:12px;color:#444;text-align:right"><div>Imprimé le ${fmtDate}</div><div>Période : ${filterDate||"Toutes dates"}</div></div></div><div><strong>Service :</strong> ${service.name}</div>${service.address?`<div><strong>Adresse :</strong> ${service.address}</div>`:""}<div class="stat"><div class="num">${list.length}</div><div class="lbl">Repas servis</div></div>
  ${service.unitPrice>0?`<div class="stat" style="margin-left:12px"><div class="num" style="font-size:18px">${new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(list.length*service.unitPrice)}</div><div class="lbl">Total à facturer</div></div>`:""}<div class="note">Ce document liste les repas servis au titre du service partenaire (hors paiements espèces).${service.unitPrice>0?" Tarif unitaire convenu : "+new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(service.unitPrice)+" / repas.":""}</div><table><thead><tr><th>#</th><th>Date</th><th>Heure</th><th>Nom</th><th>Téléphone</th><th>Matricule</th><th>Commande</th><th>Lieu</th></tr></thead><tbody>${rows}</tbody></table><div class="footer">CHEZ ALIEFÊ · Facture générée automatiquement · ${fmtDate}</div></body></html>`;
  const w = window.open("","_blank");
  if (!w) return;
  w.document.write(html); w.document.close(); w.focus();
  setTimeout(()=>w.print(), 500);
}

// ══════════════════════════════════════════════════════════════════════
// PDF RAPPORT DE VENTE POS
// ══════════════════════════════════════════════════════════════════════
function printVenteReport(sales, filterDate) {
  const list    = filterDate ? sales.filter(s=>s.date===filterDate) : sales;
  const fmtXOF  = v => new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(v);
  const fmtDate = new Date().toLocaleDateString("fr-FR");
  const grandTotal = list.reduce((s,x)=>s+x.total,0);
  const MODES = ["Espèces","Wave","Orange Money","MTN Money","Moov Money"];
  const catRows = MODES.map(m=>{const arr=list.filter(s=>s.payMode===m);return arr.length===0?"":
    `<tr><td style="padding:6px 10px">${m}</td><td style="padding:6px 10px;text-align:center">${arr.length}</td><td style="padding:6px 10px;text-align:right;font-weight:700">${fmtXOF(arr.reduce((s,x)=>s+x.total,0))}</td></tr>`;}).join("");
  const saleRows = list.map((s,i)=>`<tr style="background:${i%2===0?"#fff":"#f8f8f8"}"><td style="padding:5px 8px">${s.date} ${s.time}</td><td style="padding:5px 8px">${s.items.map(it=>it.label+(it.variant?" ("+it.variant+")":"")+" x"+it.qty).join(", ")}</td><td style="padding:5px 8px;text-align:center">${s.payMode}</td><td style="padding:5px 8px;text-align:right;font-weight:700">${fmtXOF(s.total)}</td></tr>`).join("");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Rapport Vente</title><style>body{font-family:'Georgia',serif;margin:0;padding:24px;color:#1a1a1a}.header{display:flex;justify-content:space-between;border-bottom:3px solid #c8920a;padding-bottom:12px;margin-bottom:20px}.title{font-size:22px;font-weight:900;color:#c8920a}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:20px}.stat{background:#f5e6c8;border:1px solid #c8920a;border-radius:8px;padding:12px;text-align:center}.stat .num{font-size:24px;font-weight:900;color:#c8920a}.stat .lbl{font-size:10px;color:#666}table{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:20px}th{background:#1a1410;color:#f5e6c8;padding:8px;text-align:left;font-size:10px;text-transform:uppercase}td{border-bottom:1px solid #eee}.footer{text-align:center;margin-top:20px;font-size:10px;color:#aaa;border-top:1px solid #eee;padding-top:10px}</style></head><body><div class="header"><div><div class="title">CHEZ ALIEFÊ — Rapport de Vente</div><div style="font-size:12px;color:#666">${filterDate||"Toutes dates"}</div></div><div style="font-size:12px;color:#444">Imprimé le ${fmtDate}</div></div><div class="stats"><div class="stat"><div class="num">${list.length}</div><div class="lbl">Ventes</div></div><div class="stat"><div class="num" style="font-size:16px">${fmtXOF(grandTotal)}</div><div class="lbl">Total</div></div><div class="stat"><div class="num">${list.reduce((s,x)=>s+x.items.reduce((a,b)=>a+b.qty,0),0)}</div><div class="lbl">Articles</div></div></div><table><thead><tr><th>Mode</th><th style="text-align:center">Ventes</th><th style="text-align:right">Montant</th></tr></thead><tbody>${catRows}<tr style="background:#f5e6c8"><td style="padding:8px 10px;font-weight:900">TOTAL</td><td style="padding:8px 10px;text-align:center;font-weight:900">${list.length}</td><td style="padding:8px 10px;text-align:right;font-weight:900;color:#c8920a">${fmtXOF(grandTotal)}</td></tr></tbody></table><table><thead><tr><th>Date/Heure</th><th>Articles</th><th style="text-align:center">Paiement</th><th style="text-align:right">Montant</th></tr></thead><tbody>${saleRows}</tbody></table><div class="footer">CHEZ ALIEFÊ · Rapport généré automatiquement · ${fmtDate}</div></body></html>`;
  const w = window.open("","_blank");
  if (!w) return;
  w.document.write(html); w.document.close(); w.focus();
  setTimeout(()=>w.print(), 500);
}

// ══════════════════════════════════════════════════════════════════════
// POS — ONGLET VENTE SUR PLACE
// ══════════════════════════════════════════════════════════════════════
function POSTab({ menuLib, onAddSale }) {
  const [cart, setCart]         = useState([]);
  const [payMode, setPayMode]   = useState("Espèces");
  const [selectingMenu, setSelectingMenu] = useState(null);
  const [posProtein, setPosProtein] = useState("");
  const [posSide, setPosSide]       = useState("");
  const [done, setDone]             = useState(false);
  const PAY_MODES = ["Espèces","Wave","Orange Money","MTN Money","Moov Money"];
  const fmtXOF = v => new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(v);
  const total = cart.reduce((s,it)=>s+it.price*it.qty, 0);

  const startAdd = (menu) => {
    setSelectingMenu(menu);
    setPosProtein(menu.proteins?.[0]||"");
    setPosSide(menu.hasSides&&menu.sides?.length ? menu.sides[0] : "");
  };

  const confirmAdd = () => {
    if (!selectingMenu) return;
    const variant = [posProtein, posSide].filter(Boolean).join(" · ");
    const key = selectingMenu.id+"|"+variant;
    setCart(prev => {
      const ex = prev.find(x=>x.key===key);
      if (ex) return prev.map(x=>x.key===key?{...x,qty:x.qty+1}:x);
      return [...prev, {key, id:selectingMenu.id, label:selectingMenu.label, price:selectingMenu.price||0, qty:1, variant}];
    });
    setSelectingMenu(null);
  };

  const changeQty = (key, delta) => setCart(prev=>prev.map(x=>x.key===key?{...x,qty:Math.max(1,x.qty+delta)}:x).filter(x=>x.qty>0));
  const removeItem = (key) => setCart(prev=>prev.filter(x=>x.key!==key));

  const handleSell = () => {
    if (cart.length===0) return;
    const sale = {
      id: Math.random().toString(36).slice(2,9),
      date: new Date().toLocaleDateString("fr-FR"),
      time: new Date().toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"}),
      items: cart, total, payMode,
    };
    onAddSale(sale);
    printPOSTicket(cart, total, payMode, "CHEZ ALIEFÊ");
    setCart([]); setDone(true);
    setTimeout(()=>setDone(false), 2500);
  };

  return (
    <div className="space-y-4">
      {selectingMenu && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" style={{background:"rgba(0,0,0,.5)"}} onClick={()=>setSelectingMenu(null)}>
          <div className="w-full max-w-lg rounded-t-3xl p-5 pb-8 space-y-4" style={{background:"var(--card)"}} onClick={e=>e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <p className="font-black text-lg" style={{color:"var(--gold)"}}>{selectingMenu.label}</p>
              <button onClick={()=>setSelectingMenu(null)} className="text-gray-400 font-bold text-lg">✕</button>
            </div>
            {selectingMenu.proteins?.length > 0 && (
              <div>
                <p className="text-xs font-bold mb-2" style={{color:"var(--muted)"}}>🥩 Protéine</p>
                <div className="flex flex-wrap gap-2">
                  {selectingMenu.proteins.map(p=>(
                    <button key={p} onClick={()=>setPosProtein(p)} className="px-3 py-1.5 rounded-xl text-sm font-semibold"
                      style={{background:posProtein===p?"var(--gold)":"var(--soft)",color:posProtein===p?"#fff":"var(--cream)",border:`2px solid ${posProtein===p?"var(--gold)":"var(--border)"}`}}>{p}</button>
                  ))}
                </div>
              </div>
            )}
            {selectingMenu.hasSides && selectingMenu.sides?.length > 0 && (
              <div>
                <p className="text-xs font-bold mb-2" style={{color:"var(--muted)"}}>🍚 Accompagnement</p>
                <div className="flex flex-wrap gap-2">
                  {selectingMenu.sides.map(s=>(
                    <button key={s} onClick={()=>setPosSide(s)} className="px-3 py-1.5 rounded-xl text-sm font-semibold"
                      style={{background:posSide===s?"var(--accent)":"var(--soft)",color:posSide===s?"#fff":"var(--cream)",border:`2px solid ${posSide===s?"var(--accent)":"var(--border)"}`}}>{s}</button>
                  ))}
                </div>
              </div>
            )}
            <button onClick={confirmAdd} className="w-full py-3 rounded-xl font-black text-sm" style={{background:"var(--gold)",color:"#fff"}}>
              ➕ Ajouter — {fmtXOF(selectingMenu.price||0)}
            </button>
          </div>
        </div>
      )}
      {done && (
        <div className="rounded-xl px-4 py-3 text-center" style={{background:"#e8f5e9",border:"1px solid var(--accent)"}}>
          <p className="font-bold text-sm" style={{color:"var(--accent)"}}>✅ Vente enregistrée — Ticket imprimé !</p>
        </div>
      )}
      <div>
        <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{color:"var(--muted)"}}>Plats disponibles</p>
        <div className="grid grid-cols-2 gap-2">
          {menuLib.map(menu=>(
            <button key={menu.id} onClick={()=>startAdd(menu)} className="rounded-xl p-3 text-left active:scale-95"
              style={{background:"var(--card)",border:"1px solid var(--border)",boxShadow:"var(--shadow)"}}>
              {menu.imageUrl && <img src={menu.imageUrl} alt="" className="w-full h-20 object-cover rounded-lg mb-2"/>}
              <p className="font-bold text-sm" style={{color:"var(--cream)"}}>{menu.label}</p>
              <p className="text-xs font-black mt-0.5" style={{color:"var(--gold)"}}>{fmtXOF(menu.price||0)}</p>
            </button>
          ))}
          {menuLib.length===0 && (
            <p className="col-span-2 text-center py-6 text-sm" style={{color:"var(--muted)"}}>Aucun plat configuré dans les menus.</p>
          )}
        </div>
      </div>
      {cart.length > 0 && (
        <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"2px solid var(--gold)"}}>
          <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--gold)"}}>🧾 Ticket en cours</p>
          <div className="space-y-2">
            {cart.map(it=>(
              <div key={it.key} className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold" style={{color:"var(--cream)"}}>{it.label}</p>
                  {it.variant && <p className="text-xs" style={{color:"var(--muted)"}}>{it.variant}</p>}
                </div>
                <div className="flex items-center gap-1">
                  <button onClick={()=>changeQty(it.key,-1)} className="w-7 h-7 rounded-lg font-bold text-sm" style={{background:"var(--soft)",color:"var(--cream)"}}>−</button>
                  <span className="w-6 text-center font-bold text-sm" style={{color:"var(--cream)"}}>{it.qty}</span>
                  <button onClick={()=>changeQty(it.key,+1)} className="w-7 h-7 rounded-lg font-bold text-sm" style={{background:"var(--soft)",color:"var(--cream)"}}>+</button>
                </div>
                <p className="text-sm font-black w-20 text-right flex-shrink-0" style={{color:"var(--gold)"}}>{fmtXOF(it.price*it.qty)}</p>
                <button onClick={()=>removeItem(it.key)} className="text-xs" style={{color:"#ef4444"}}>✕</button>
              </div>
            ))}
          </div>
          <div className="border-t pt-3 flex items-center justify-between" style={{borderColor:"var(--border)"}}>
            <p className="font-black text-lg" style={{color:"var(--cream)"}}>TOTAL</p>
            <p className="font-black text-xl" style={{color:"var(--gold)"}}>{fmtXOF(total)}</p>
          </div>
          <div>
            <p className="text-xs font-bold mb-2" style={{color:"var(--muted)"}}>Mode de paiement</p>
            <div className="flex flex-wrap gap-2">
              {PAY_MODES.map(m=>(
                <button key={m} onClick={()=>setPayMode(m)} className="px-3 py-1.5 rounded-xl text-xs font-bold"
                  style={{background:payMode===m?"var(--gold)":"var(--soft)",color:payMode===m?"#fff":"var(--cream)",border:`1px solid ${payMode===m?"var(--gold)":"var(--border)"}`}}>{m}</button>
              ))}
            </div>
          </div>
          <button onClick={handleSell} className="w-full py-4 rounded-xl font-black text-base" style={{background:"var(--accent)",color:"#fff"}}>
            🖨️ Encaisser &amp; Imprimer le ticket
          </button>
          <button onClick={()=>setCart([])} className="w-full py-2 rounded-xl text-sm" style={{background:"var(--soft)",color:"#ef4444"}}>
            🗑 Vider le ticket
          </button>
        </div>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════
// FACTURES — ONGLET FACTURATION SERVICES
// ══════════════════════════════════════════════════════════════════════
function FacturesTab({ orders, services, onUpdateStatus }) {
  const [selSvc, setSelSvc]       = useState("");
  const [periode, setPeriode]     = useState("hebdo"); // "hebdo" | "mensuel" | "custom"
  const [customStart, setCustomStart] = useState("");
  const [customEnd,   setCustomEnd]   = useState("");
  const [confirming,  setConfirming]  = useState(false);
  const [marking,     setMarking]     = useState(false);

  const fmtXOF = v => new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(v||0);

  const svc = services.find(s=>s.id===selSvc);

  // Calcul plage de dates selon période
  const getRange = () => {
    const now = new Date();
    if (periode === "hebdo") {
      const day = now.getDay() || 7;
      const mon = new Date(now); mon.setDate(now.getDate() - day + 1);
      const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
      return { start: mon.toLocaleDateString("fr-FR"), end: sun.toLocaleDateString("fr-FR") };
    }
    if (periode === "mensuel") {
      const start = new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString("fr-FR");
      const end   = new Date(now.getFullYear(), now.getMonth()+1, 0).toLocaleDateString("fr-FR");
      return { start, end };
    }
    return { start: customStart, end: customEnd };
  };

  const inRange = (dateStr, range) => {
    if (!range.start || !range.end) return true;
    const parse = s => { const [d,m,y]=s.split("/"); return new Date(+y,+m-1,+d); };
    try { const d=parse(dateStr); return d>=parse(range.start) && d<=parse(range.end); } catch { return false; }
  };

  const range = getRange();
  const list = orders.filter(o =>
    o.service_id === selSvc &&
    !o.is_paid &&
    o.status !== "cancelled" &&
    o.status !== "invoiced" &&
    inRange(o.date, range)
  );
  const invoiced = orders.filter(o => o.service_id === selSvc && o.status === "invoiced");

  const unitPrice = svc?.unitPrice || 0;
  const totalNet  = list.length * unitPrice;

  const handleMarkInvoiced = async () => {
    if (!confirming) { setConfirming(true); return; }
    setMarking(true);
    for (const o of list) {
      try { await updateOrderStatus(o.id, { status: "invoiced" }); } catch(e) {}
    }
    // Générer le PDF après marquage
    if (svc) printFacturePDF(svc, list, range);
    setMarking(false);
    setConfirming(false);
  };

  const printFacturePDF = (svc, items, range) => {
    const fmtXOFl = v => new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(v||0);
    const now = new Date().toLocaleDateString("fr-FR");
    const invoiceNum = `FACT-${Date.now().toString().slice(-6)}`;
    const rows = items.map((o,i)=>`
      <tr style="background:${i%2===0?"#fff":"#f9fafb"}">
        <td style="padding:6px 10px;font-size:11px;color:#6b7280">${i+1}</td>
        <td style="padding:6px 10px;font-size:11px;font-weight:600">${o.client_name||"—"}</td>
        ${o.member_code?`<td style="padding:6px 10px;font-size:11px;font-family:monospace;color:#c8920a">${o.member_code}</td>`:"<td></td>"}
        <td style="padding:6px 10px;font-size:11px">${o.dish||"—"}${o.protein?` · ${o.protein}`:""}</td>
        <td style="padding:6px 10px;font-size:11px;color:#6b7280">${o.date}</td>
        <td style="padding:6px 10px;font-size:11px;text-align:right;font-weight:700">${fmtXOFl(svc.unitPrice)}</td>
      </tr>`).join("");

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>Facture ${invoiceNum}</title>
    <style>
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;900&display=swap');
      body{font-family:'Inter',sans-serif;margin:0;padding:32px;color:#111;background:#fff}
      .header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:40px;padding-bottom:24px;border-bottom:3px solid #c8920a}
      .logo{font-size:28px;font-weight:900;color:#c8920a;letter-spacing:2px}
      .invoice-num{font-size:13px;color:#6b7280;margin-top:4px}
      .parties{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-bottom:32px}
      .party h3{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;color:#9ca3af;margin-bottom:8px}
      .party p{font-size:13px;color:#374151;line-height:1.6}
      .party strong{color:#111;font-size:14px}
      .summary{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:32px}
      .sum-box{background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:16px;text-align:center}
      .sum-box .val{font-size:24px;font-weight:900;color:#c8920a}
      .sum-box .lbl{font-size:10px;color:#9ca3af;text-transform:uppercase;letter-spacing:1px;margin-top:4px}
      table{width:100%;border-collapse:collapse;margin-bottom:32px}
      thead th{background:#1a1410;color:#fff;padding:10px;font-size:10px;text-transform:uppercase;letter-spacing:1px;text-align:left}
      .total-row{background:#c8920a!important;color:#fff}
      .total-row td{padding:12px 10px;font-size:13px;font-weight:900;color:#fff}
      .footer{text-align:center;font-size:11px;color:#9ca3af;margin-top:40px;padding-top:20px;border-top:1px solid #e5e7eb}
      .periode-badge{display:inline-block;background:#fef3c7;color:#b45309;padding:4px 12px;border-radius:20px;font-size:11px;font-weight:700;margin-bottom:8px}
      @media print{body{padding:16px}}
    </style></head><body>
    <div class="header">
      <div>
        <div class="logo">✦ CHEZ ALIEFÊ</div>
        <div class="invoice-num">Facture N° ${invoiceNum} · Émise le ${now}</div>
        <div class="periode-badge">📅 Période : ${range.start} → ${range.end}</div>
      </div>
      <div style="text-align:right">
        <p style="font-size:28px;font-weight:900;color:#111">FACTURE</p>
        <p style="font-size:12px;color:#6b7280;margin-top:4px">Service partenaire</p>
      </div>
    </div>
    <div class="parties">
      <div class="party">
        <h3>Émetteur</h3>
        <p><strong>Restaurant CHEZ ALIEFÊ</strong><br/>Service de livraison premium<br/>Abidjan, Côte d'Ivoire</p>
      </div>
      <div class="party">
        <h3>Facturé à</h3>
        <p>
          <strong>${svc.name}</strong>
          ${svc.billing_contact?`<br/>${svc.billing_contact}`:""}
          ${svc.billing_address?`<br/>📍 ${svc.billing_address}`:""}
          ${svc.billing_email?`<br/>✉️ ${svc.billing_email}`:""}
          ${svc.billing_phone?`<br/>📞 ${svc.billing_phone}`:""}
          ${svc.billing_ref?`<br/>Réf : ${svc.billing_ref}`:""}
        </p>
      </div>
    </div>
    <div class="summary">
      <div class="sum-box"><div class="val">${items.length}</div><div class="lbl">Repas livrés</div></div>
      <div class="sum-box"><div class="val">${fmtXOFl(svc.unitPrice)}</div><div class="lbl">Prix / repas</div></div>
      <div class="sum-box"><div class="val">${fmtXOFl(items.length * svc.unitPrice)}</div><div class="lbl">Total à régler</div></div>
    </div>
    <table>
      <thead><tr><th>#</th><th>Bénéficiaire</th><th>Matricule</th><th>Plat</th><th>Date</th><th style="text-align:right">Montant</th></tr></thead>
      <tbody>${rows}
        <tr class="total-row">
          <td colspan="5">TOTAL — ${items.length} repas × ${fmtXOFl(svc.unitPrice)}</td>
          <td style="text-align:right">${fmtXOFl(items.length * svc.unitPrice)}</td>
        </tr>
      </tbody>
    </table>
    <div class="footer">CHEZ ALIEFÊ · Facture générée le ${now} · Merci de votre confiance 🙏</div>
    <div style="text-align:center;margin-top:20px;display:none" class="no-print">
      <button onclick="window.print()" style="background:#c8920a;color:#fff;border:none;padding:12px 32px;border-radius:24px;font-size:14px;font-weight:bold;cursor:pointer">🖨️ Imprimer la facture</button>
    </div>
    </body></html>`;
    const w = window.open("","_blank"); if(!w) return;
    w.document.write(html); w.document.close(); w.focus();
    setTimeout(()=>w.print(), 400);
  };

  return (
    <div className="space-y-4">
      <p className="text-xs" style={{color:"var(--muted)"}}>Générez des factures par service sur une période donnée. Les commandes facturées sont verrouillées.</p>

      {/* Choix service */}
      <select value={selSvc} onChange={e=>{setSelSvc(e.target.value);setConfirming(false);}}
        className="w-full rounded-xl px-4 py-3 text-sm outline-none"
        style={{background:"var(--card)",border:"1px solid var(--border)",color:"var(--cream)"}}>
        <option value="">— Choisir un service —</option>
        {services.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select>

      {/* Choix période */}
      <div className="grid grid-cols-3 gap-2">
        {[{v:"hebdo",l:"📅 Semaine"},{v:"mensuel",l:"🗓️ Mois"},{v:"custom",l:"✏️ Perso"}].map(p=>(
          <button key={p.v} onClick={()=>setPeriode(p.v)}
            className="py-2.5 rounded-xl text-xs font-bold"
            style={{background:periode===p.v?"var(--gold)":"var(--soft)",color:periode===p.v?"#fff":"var(--muted)",border:`1.5px solid ${periode===p.v?"var(--gold)":"var(--border)"}`}}>
            {p.l}
          </button>
        ))}
      </div>

      {periode==="custom" && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <p className="text-xs mb-1" style={{color:"var(--muted)"}}>Du (jj/mm/aaaa)</p>
            <input value={customStart} onChange={e=>setCustomStart(e.target.value)} placeholder="01/05/2026"
              className="w-full rounded-xl px-3 py-2 text-sm outline-none"
              style={{background:"var(--soft)",border:"1px solid var(--border)",color:"var(--cream)"}}/>
          </div>
          <div>
            <p className="text-xs mb-1" style={{color:"var(--muted)"}}>Au (jj/mm/aaaa)</p>
            <input value={customEnd} onChange={e=>setCustomEnd(e.target.value)} placeholder="31/05/2026"
              className="w-full rounded-xl px-3 py-2 text-sm outline-none"
              style={{background:"var(--soft)",border:"1px solid var(--border)",color:"var(--cream)"}}/>
          </div>
        </div>
      )}

      {/* Badge période */}
      {range.start && range.end && (
        <div className="rounded-xl px-4 py-2 text-center" style={{background:"#fef3c7",border:"1px solid #fcd34d"}}>
          <p className="text-xs font-bold" style={{color:"#b45309"}}>📅 {range.start} → {range.end}</p>
        </div>
      )}

      {selSvc && (
        <>
          {/* Infos service billing */}
          {(svc?.billing_contact||svc?.billing_email||svc?.billing_address) && (
            <div className="rounded-xl p-3 space-y-1" style={{background:"var(--soft)",border:"1px solid var(--border)"}}>
              <p className="text-xs font-bold" style={{color:"var(--gold)"}}>📋 Infos facturation</p>
              {svc.billing_contact && <p className="text-xs" style={{color:"var(--cream)"}}>{svc.billing_contact}</p>}
              {svc.billing_address && <p className="text-xs" style={{color:"var(--muted)"}}>📍 {svc.billing_address}</p>}
              {svc.billing_email   && <p className="text-xs" style={{color:"var(--muted)"}}>{svc.billing_email}</p>}
              {svc.billing_ref     && <p className="text-xs" style={{color:"var(--muted)"}}>Réf: {svc.billing_ref}</p>}
            </div>
          )}

          {/* Récap commandes */}
          <div className="rounded-xl p-4 space-y-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
            <div className="flex items-center justify-between">
              <div>
                <p className="font-bold text-sm" style={{color:"var(--cream)"}}>{svc?.name}</p>
                <p className="text-xs" style={{color:"var(--muted)"}}>{list.length} repas à facturer</p>
                {unitPrice>0 && (
                  <p className="text-xs font-semibold mt-0.5" style={{color:"var(--muted)"}}>
                    Tarif unitaire : <strong style={{color:"var(--gold)"}}>{fmtXOF(unitPrice)}</strong> / repas
                  </p>
                )}
              </div>
              <div className="text-right">
                <p className="text-2xl font-black" style={{color:"var(--gold)"}}>{list.length}</p>
                {unitPrice>0 && (
                  <p className="text-sm font-black" style={{color:"var(--amber)"}}>= {fmtXOF(totalNet)}</p>
                )}
              </div>
            </div>
            <div className="space-y-1 max-h-56 overflow-y-auto">
              {list.map((o,i)=>(
                <div key={o.id} className="flex items-center gap-2 py-1.5 border-b" style={{borderColor:"var(--border)"}}>
                  <span className="text-xs w-5 text-center font-bold" style={{color:"var(--muted)"}}>{i+1}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold" style={{color:"var(--cream)"}}>{o.client_name}</p>
                    <p className="text-xs" style={{color:"var(--muted)"}}>
                      {o.dish}{o.protein?` · ${o.protein}`:""} · <span style={{color:"var(--gold)"}}>{o.date}</span> {o.time&&`à ${o.time}`}
                    </p>
                    <p className="text-xs" style={{color:"var(--accent)"}}>📍 {o.delivery_location||"—"}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    {o.member_code && <p className="font-mono text-xs font-bold" style={{color:"var(--gold)"}}>🪪 {o.member_code}</p>}
                    {unitPrice>0 && <p className="text-xs font-black" style={{color:"var(--amber)"}}>{fmtXOF(unitPrice)}</p>}
                  </div>
                </div>
              ))}
              {list.length===0 && <p className="text-xs text-center py-4" style={{color:"var(--muted)"}}>Aucune commande non facturée pour cette période.</p>}
            </div>
            {/* Total récap */}
            {list.length > 0 && unitPrice > 0 && (
              <div className="rounded-xl px-4 py-3 flex items-center justify-between"
                style={{background:"#fef3c7",border:"1px solid #fcd34d"}}>
                <p className="text-sm font-black" style={{color:"#b45309"}}>
                  💰 TOTAL : {list.length} repas × {fmtXOF(unitPrice)}
                </p>
                <p className="text-lg font-black" style={{color:"#b45309"}}>{fmtXOF(totalNet)}</p>
              </div>
            )}
            {list.length > 0 && (
              <button onClick={handleMarkInvoiced} disabled={marking}
                className="w-full py-3 rounded-xl font-bold text-sm disabled:opacity-50"
                style={{background:confirming?"#065f46":"var(--gold)",color:"#fff"}}>
                {marking ? "⏳ Traitement…"
                  : confirming ? `✓ Confirmer — facturer ${list.length} commande${list.length>1?"s":""}  + générer PDF`
                  : "📋 Facturer cette période + PDF"}
              </button>
            )}

            {list.length === 0 && invoiced.length > 0 && (
              <button onClick={()=>printFacturePDF(svc, invoiced.filter(o=>inRange(o.date,range)), range)}
                className="w-full py-3 rounded-xl font-bold text-sm"
                style={{background:"var(--soft)",color:"var(--gold)",border:"1px solid var(--gold)"}}>
                🖨️ Ré-imprimer la facture de la période
              </button>
            )}
          </div>

          {/* Déjà facturées */}
          {invoiced.length > 0 && (
            <div className="rounded-xl p-3" style={{background:"#f0f9ff",border:"1px solid #bae6fd"}}>
              <p className="text-xs font-bold mb-2" style={{color:"#0369a1"}}>📋 {invoiced.length} commande{invoiced.length>1?"s":""} déjà facturée{invoiced.length>1?"s":""}</p>
              <p className="text-xs" style={{color:"#0284c7"}}>Ces commandes sont verrouillées et ne peuvent plus être annulées.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════
// RAPPORT — ONGLET RAPPORT DE VENTE POS
// ══════════════════════════════════════════════════════════════════════
function RapportTab({ sales }) {
  const [filterDate, setFilterDate] = useState(todayStr());
  const fmtXOF = v => new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(v);
  const availDates = [...new Set(sales.map(s=>s.date).filter(Boolean))].sort().reverse();
  const list = filterDate ? sales.filter(s=>s.date===filterDate) : sales;
  const grandTotal = list.reduce((s,x)=>s+x.total,0);
  const MODES = [{key:"Espèces",icon:"💵",color:"#b45309"},{key:"Wave",icon:"📱",color:"#1d4ed8"},{key:"Orange Money",icon:"🟠",color:"#ea580c"},{key:"MTN Money",icon:"💛",color:"#d97706"},{key:"Moov Money",icon:"🔵",color:"#0369a1"}];

  return (
    <div className="space-y-4">
      <select value={filterDate} onChange={e=>setFilterDate(e.target.value)} className="w-full rounded-xl px-4 py-3 text-sm outline-none"
        style={{background:"var(--card)",border:"1px solid var(--border)",color:"var(--cream)"}}>
        <option value="">📅 Toutes les dates</option>
        {availDates.map(d=><option key={d} value={d}>{relativeDateLabel(d)}</option>)}
      </select>
      <div className="rounded-xl p-4 text-center" style={{background:"var(--gold)"}}>
        <p className="text-xs font-bold uppercase tracking-wider text-white opacity-80">Total ventes</p>
        <p className="text-3xl font-black text-white mt-1">{fmtXOF(grandTotal)}</p>
        <p className="text-xs text-white opacity-70 mt-0.5">{list.length} vente{list.length>1?"s":""}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {MODES.map(m=>{const arr=list.filter(s=>s.payMode===m.key);return arr.length>0&&(
          <div key={m.key} className="rounded-xl p-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
            <p className="text-lg">{m.icon}</p>
            <p className="text-xs font-semibold mt-1" style={{color:"var(--muted)"}}>{m.key}</p>
            <p className="font-black text-sm" style={{color:m.color}}>{fmtXOF(arr.reduce((s,x)=>s+x.total,0))}</p>
            <p className="text-xs" style={{color:"var(--muted)"}}>{arr.length} vente{arr.length>1?"s":""}</p>
          </div>
        );})}
      </div>
      {list.length>0 && (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider" style={{color:"var(--muted)"}}>Détail des ventes</p>
          {list.slice().reverse().map(s=>(
            <div key={s.id} className="rounded-xl p-3" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-xs" style={{color:"var(--muted)"}}>{s.date} {s.time} · {s.payMode}</p>
                  <p className="text-sm font-semibold mt-0.5" style={{color:"var(--cream)"}}>
                    {s.items.map(it=>it.label+(it.variant?" ("+it.variant+")":"")+" x"+it.qty).join(", ")}
                  </p>
                </div>
                <p className="font-black text-sm flex-shrink-0" style={{color:"var(--gold)"}}>{fmtXOF(s.total)}</p>
              </div>
            </div>
          ))}
        </div>
      )}
      {list.length===0 && <p className="text-center py-8 text-sm" style={{color:"var(--muted)"}}>Aucune vente{filterDate?` le ${filterDate}`:""}.</p>}
      <button onClick={()=>printVenteReport(sales,filterDate)} disabled={list.length===0}
        className="w-full py-3 rounded-xl font-bold text-sm disabled:opacity-40"
        style={{background:"#1e3a5f",color:"#93c5fd",border:"1px solid #2d5a8e"}}>
        🖨️ Exporter rapport PDF
      </button>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════
// COMMANDES LIVRAISON — ONGLET COMMANDES
// ══════════════════════════════════════════════════════════════════════
function CommandesTab({ orders, onUpdateStatus }) {
  const [filterDate, setFilterDate] = useState(todayStr());
  const [caisseTab, setCaisseTab]   = useState("pending");
  const fmtXOF = v => new Intl.NumberFormat("fr-CI",{style:"currency",currency:"XOF",maximumFractionDigits:0}).format(v);
  const allPending   = orders.filter(o=>!o.status||o.status==="pending");
  const allDelivered = orders.filter(o=>o.status==="delivered"||o.status==="paid");
  const applyFilter  = list => filterDate ? list.filter(o=>o.date===filterDate) : list;
  const pending   = applyFilter(allPending);
  const delivered = applyFilter(allDelivered);
  const availDates = [...new Set(orders.map(o=>o.date).filter(Boolean))].sort().reverse();

  const statusInfo = (o) => {
    if (o.status==="paid")      return {label:"Encaissé ✓",color:"#059669",bg:"#e8f5e9"};
    if (o.status==="delivered") return {label:"Livré ✓",   color:"#c8920a",bg:"#fef9ec"};
    return                             {label:"En attente",color:"var(--muted)",bg:"var(--soft)"};
  };

  const OrderCard = ({o}) => {
    const st = statusInfo(o);
    const isService = !!o.service_id && o.service_id!=="";
    const isPending = !o.status||o.status==="pending";
    return (
      <div className="rounded-xl p-3 space-y-2" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-bold text-sm" style={{color:"var(--cream)"}}>{o.client_name}</p>
              {o.member_code&&<span className="font-mono text-xs px-1.5 py-0.5 rounded" style={{background:"var(--soft)",color:"var(--gold)"}}>🪪 {o.member_code}</span>}
              <p className="text-xs" style={{color:"var(--muted)"}}>{o.date} {o.time}</p>
            </div>
            <p className="text-xs" style={{color:"var(--muted)"}}>{o.phone}</p>
            <p className="text-sm font-semibold mt-0.5" style={{color:"var(--gold)"}}>{o.dish}{o.protein?` · ${o.protein}`:""}{o.side?` · ${o.side}`:""}</p>
            <p className="text-xs" style={{color:"var(--accent)"}}>📍 {o.delivery_location||"—"}</p>
          </div>
          <span className="text-xs font-bold px-2 py-1 rounded-lg flex-shrink-0" style={{background:st.bg,color:st.color}}>{st.label}</span>
        </div>
        {isService
          ? <div className="flex items-center justify-between rounded-lg px-3 py-2" style={{background:"#e8f5e9",border:"1px solid #059669"}}>
              <span className="text-xs font-semibold" style={{color:"var(--accent)"}}>🏢 {o.service_name} — Offert</span>
              {isPending&&<button onClick={()=>onUpdateStatus(o.id,"delivered")} className="text-xs font-black px-3 py-1.5 rounded-lg" style={{background:"var(--accent)",color:"#fff"}}>✓ Livré</button>}
            </div>
          : <div className="flex items-center justify-between rounded-lg px-3 py-2" style={{background:"#fff3e0",border:"1px solid var(--amber)"}}>
              <span className="text-sm font-black" style={{color:"var(--amber)"}}>{o.price?fmtXOF(o.price):"—"}</span>
              {isPending&&<button onClick={()=>onUpdateStatus(o.id,"paid")} className="text-xs font-black px-3 py-1.5 rounded-lg" style={{background:"var(--amber)",color:"#fff"}}>💵 Livré + Encaissé</button>}
            </div>
        }
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <select value={filterDate} onChange={e=>setFilterDate(e.target.value)} className="w-full rounded-xl px-4 py-3 text-sm outline-none"
        style={{background:"var(--card)",border:"1px solid var(--border)",color:"var(--cream)"}}>
        <option value="">📅 Toutes les commandes</option>
        {availDates.map(d=><option key={d} value={d}>{relativeDateLabel(d)}</option>)}
      </select>
      <div className="grid grid-cols-3 gap-2">
        {[{label:"En attente",val:applyFilter(allPending).length,color:"var(--cream)"},{label:"Espèces",val:applyFilter(allPending).filter(o=>o.is_paid).length,color:"var(--amber)"},{label:"Services",val:applyFilter(allPending).filter(o=>!o.is_paid&&o.service_id).length,color:"#34d399"}].map(s=>(
          <div key={s.label} className="rounded-xl p-3 text-center" style={{background:"var(--card)",border:"1px solid var(--border)"}}>
            <p className="text-xl font-black" style={{color:s.color}}>{s.val}</p>
            <p className="text-xs" style={{color:"var(--muted)"}}>{s.label}</p>
          </div>
        ))}
      </div>
      <div className="flex border-b" style={{borderColor:"var(--border)"}}>
        {[{id:"pending",label:`⏳ En attente (${pending.length})`},{id:"delivered",label:`✅ Traités (${delivered.length})`}].map(t=>(
          <button key={t.id} onClick={()=>setCaisseTab(t.id)} className="flex-1 py-2.5 text-xs font-semibold"
            style={{color:caisseTab===t.id?"var(--gold)":"var(--muted)",borderBottom:caisseTab===t.id?"2px solid var(--gold)":"2px solid transparent"}}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="space-y-2">
        {caisseTab==="pending"&&(pending.length===0?<p className="text-center py-8 text-sm" style={{color:"var(--muted)"}}>Aucune commande en attente.</p>:pending.map(o=><OrderCard key={o.id} o={o}/>))}
        {caisseTab==="delivered"&&(delivered.length===0?<p className="text-center py-8 text-sm" style={{color:"var(--muted)"}}>Aucune commande traitée.</p>:delivered.map(o=><OrderCard key={o.id} o={o}/>))}
      </div>
    </div>
  );
}

function CaissePage({ orders, services, menuLib, onUpdateStatus, onBack }) {
  const [tab, setTab] = useState("commandes");
  const [sales, setSales] = useState([]); // ventes POS locales (session)

  const TABS = [
    {id:"commandes", label:"📦 Commandes"},
    {id:"vente",     label:"🛒 Vente"},
    {id:"factures",  label:"📄 Factures"},
    {id:"rapport",   label:"📊 Rapport"},
  ];

  return (
    <div className="min-h-screen pb-16" style={{background:"var(--bg)"}}>
      <header className="py-4 px-4 flex items-center justify-between" style={{borderBottom:"1px solid var(--border)"}}>
        <div className="flex items-center gap-3">
          <button onClick={onBack} className="text-xs" style={{color:"var(--muted)"}}>← Menu</button>
          <div>
            <p className="text-xs tracking-widest uppercase" style={{color:"var(--gold)"}}>Caisse</p>
            <h1 className="text-base font-black" style={{color:"var(--cream)",fontFamily:"var(--font-display)"}}>CHEZ ALIEFÊ</h1>
          </div>
        </div>
      </header>
      <div className="flex border-b overflow-x-auto" style={{borderColor:"var(--border)"}}>
        {TABS.map(t=>(
          <button key={t.id} onClick={()=>setTab(t.id)}
            className="flex-shrink-0 px-4 py-3 text-xs font-semibold whitespace-nowrap"
            style={{color:tab===t.id?"var(--gold)":"var(--muted)",borderBottom:tab===t.id?"2px solid var(--gold)":"2px solid transparent"}}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="max-w-lg mx-auto px-4 pt-4">
        {tab==="commandes" && <CommandesTab orders={orders} onUpdateStatus={onUpdateStatus}/>}
        {tab==="vente"     && <POSTab menuLib={menuLib} sales={sales} onAddSale={s=>setSales(prev=>[...prev,s])}/>}
        {tab==="factures"  && <FacturesTab orders={orders} services={services} onUpdateStatus={onUpdateStatus}/>}
        {tab==="rapport"   && <RapportTab sales={sales}/>}
      </div>
    </div>
  );
}

// ── LOGIN CAISSE ──────────────────────────────────────────────────────────
function LoginCaisse({ onLogin, onBack }) {
  const [pwd, setPwd]         = useState("");
  const [err, setErr]         = useState(false);
  const [loading, setLoading] = useState(false);

  const check = async () => {
    if (!pwd.trim()) return;
    setLoading(true);
    const ok = await checkPassword("caisse", pwd);
    setLoading(false);
    if (ok) { onLogin(); }
    else { setErr(true); setTimeout(()=>setErr(false), 1500); }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{background:"var(--bg)"}}>
      <div className="w-full max-w-xs space-y-4">
        <div className="text-center mb-6">
          <p className="text-4xl mb-2">🧾</p>
          <h2 className="font-black text-xl" style={{color:"var(--cream)",fontFamily:"var(--font-display)"}}>Accès Caisse</h2>
        </div>
        <input type="password" value={pwd} onChange={e=>setPwd(e.target.value)}
          onKeyDown={e=>e.key==="Enter"&&check()}
          placeholder="Mot de passe caisse"
          className="w-full rounded-xl px-4 py-3 text-sm outline-none"
          style={{background:"var(--card)",border:`1px solid ${err?"#ef4444":"var(--border)"}`,color:"var(--cream)"}}/>
        {err && <p className="text-xs text-red-400 text-center">Mot de passe incorrect</p>}
        <button onClick={check} disabled={loading}
          className="w-full py-3 rounded-xl font-black text-sm disabled:opacity-50"
          style={{background:"var(--gold)",color:"#fff"}}>
          {loading ? "Vérification…" : "Entrer →"}
        </button>
        <button onClick={onBack} className="w-full text-center text-xs py-1" style={{color:"var(--muted)"}}>← Retour</button>
      </div>
    </div>
  );
}

// ── LOGIN ─────────────────────────────────────────────────────────────────
function LoginPage({ onLogin, onBack }) {
  const [pwd, setPwd]       = useState("");
  const [err, setErr]       = useState(false);
  const [loading, setLoading] = useState(false);

  const check = async () => {
    if (!pwd.trim()) return;
    setLoading(true);
    const ok = await checkPassword("admin", pwd);
    setLoading(false);
    if (ok) { onLogin(); }
    else { setErr(true); setTimeout(()=>setErr(false), 1500); }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{background:"var(--bg)"}}>
      <div className="w-full max-w-xs space-y-4">
        <div className="text-center mb-6">
          <p className="text-4xl mb-2">🔐</p>
          <h2 className="font-black text-xl" style={{color:"var(--cream)",fontFamily:"var(--font-display)"}}>Accès admin</h2>
        </div>
        <input type="password" value={pwd} onChange={e=>setPwd(e.target.value)}
          onKeyDown={e=>e.key==="Enter"&&check()}
          placeholder="Mot de passe"
          className="w-full rounded-xl px-4 py-3 text-sm outline-none"
          style={{background:"var(--card)",border:`1px solid ${err?"#ef4444":"var(--border)"}`,color:"var(--cream)"}}/>
        {err && <p className="text-xs text-red-400 text-center">Mot de passe incorrect</p>}
        <button onClick={check} disabled={loading}
          className="w-full py-3 rounded-xl font-black text-sm disabled:opacity-50"
          style={{background:"var(--gold)",color:"#fff"}}>
          {loading ? "Vérification…" : "Entrer →"}
        </button>
        <button onClick={onBack} className="w-full text-center text-xs py-1" style={{color:"var(--muted)"}}>← Retour</button>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// APP ROOT
// ═══════════════════════════════════════════════════════════════════════════
// ─── SESSION SÉCURISÉE ───────────────────────────────────────────────────
// Token signé : rôle + timestamp + salt aléatoire => ne peut pas être forgé manuellement
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8h

function makeSessionToken(role) {
  const ts   = Date.now();
  const salt = Math.random().toString(36).slice(2, 10);
  const raw  = `${role}|${ts}|${salt}`;
  // "signature" légère côté client : hashage simple non cryptographique
  // Suffisant pour empêcher la manipulation console basique
  let hash = 0;
  for (let i = 0; i < raw.length; i++) { hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0; }
  return btoa(`${raw}|${hash}`);
}

function verifySessionToken(token, expectedRole) {
  try {
    const decoded = atob(token);
    const parts   = decoded.split("|");
    if (parts.length !== 4) return false;
    const [role, ts, salt, storedHash] = parts;
    if (role !== expectedRole) return false;
    if (Date.now() - Number(ts) > SESSION_TTL_MS) return false;
    const raw = `${role}|${ts}|${salt}`;
    let hash = 0;
    for (let i = 0; i < raw.length; i++) { hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0; }
    return String(hash) === storedHash;
  } catch { return false; }
}

function App() {
  const [page, setPage] = useState(() => {
    try {
      const saved = sessionStorage.getItem("aliefe_page");
      const token = sessionStorage.getItem("aliefe_token");
      if (saved === "admin"  && verifySessionToken(token, "admin"))  return "admin";
      if (saved === "caisse" && verifySessionToken(token, "caisse")) return "caisse";
    } catch {}
    return "client";
  });

  const navigateTo = (p) => {
    if (p === "admin")  {
      const tok = makeSessionToken("admin");
      sessionStorage.setItem("aliefe_page","admin");
      sessionStorage.setItem("aliefe_token", tok);
    } else if (p === "caisse") {
      const tok = makeSessionToken("caisse");
      sessionStorage.setItem("aliefe_page","caisse");
      sessionStorage.setItem("aliefe_token", tok);
    } else {
      sessionStorage.removeItem("aliefe_page");
      sessionStorage.removeItem("aliefe_token");
    }
    setPage(p);
  };
  const [menuLib, setMenuLib]     = useState([]);
  const [dayAssign, setDayAssign] = useState({});
  const [services, setServices]   = useState([]);
  const [orders, setOrders]       = useState([]);
  const [horaires, setHoraires]   = useState({fermeture_matin:"09:30",ouverture_demain:"13:00"});
  const [loaded, setLoaded]       = useState(false);
  const [ordersDbError, setOrdersDbError] = useState(null);
  const DEFAULT_APPARENCE = {
    show_message: true,
    message_titre: "Un message de notre part",
    message_texte: "Chers clients, nous nous excusons pour tout inconvénient récent. Toutes les mesures nécessaires ont été mises en place pour garantir la livraison de vos repas avant 12h00 sans exception. ✅",
    show_banner: true,
    banner_url: "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=800&q=80",
    couleur_principale: "#c8920a",
  };
  const [appConfig, setAppConfig] = useState(DEFAULT_APPARENCE);

  useEffect(()=>{
    (async()=>{
      const cfg = await getConfig();

      // Charger menus et planning depuis config
      if(cfg) {
        // Protéger : ne charger que si non vide
        if (cfg.menu_lib && cfg.menu_lib.length > 0) setMenuLib(cfg.menu_lib);
        if (cfg.day_assign && Object.keys(cfg.day_assign).length > 0) setDayAssign(cfg.day_assign);
        if (cfg.horaires)   setHoraires({fermeture_matin:"09:30",ouverture_demain:"13:00",...cfg.horaires});
        if (cfg.apparence) setAppConfig(prev => ({...prev, ...cfg.apparence}));
      }

      // Charger services depuis la table dédiée
      const dbServices = await getServices();
      if (dbServices.length > 0) {
        const appServices = dbServices.map(s => ({
          id: s.id,
          name: s.name,
          code: s.code || "",
          address: s.address || "",
          locations: s.locations || [],
          paymentMode: s.payment_mode || "offert",
          requireMatricule: s.require_matricule !== false,
          unitPrice: s.unit_price || 0,
          employees: s.employees || [],
          deliveryTime: s.delivery_time || "",
          billing_contact: s.billing_contact || "",
          billing_email:   s.billing_email   || "",
          billing_phone:   s.billing_phone   || "",
          billing_address: s.billing_address || "",
          billing_ref:     s.billing_ref     || "",
        }));
        setServices(appServices);
      } else if (cfg?.services?.length > 0) {
        setServices(cfg.services ?? DEMO_SERVICES);
      }

      const { rows: ords, error: ordErr } = await getOrders();
      if (ordErr) setOrdersDbError(ordErr);
      setOrders(ords);
      setLoaded(true);
    })();
  },[]);

  useEffect(()=>{
    // Écoute temps réel des commandes via Firebase onSnapshot
    let isInitial = true;
    const q = query(collection(db, "orders"), orderBy("created_at", "desc"), limit(200));
    const unsub = onSnapshot(q, (snap) => {
      if (isInitial) {
        // Chargement initial : on remplace la liste complète
        const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        setOrders(rows);
        isInitial = false;
      } else {
        // Mises à jour incrémentales
        snap.docChanges().forEach(change => {
          const data = { id: change.doc.id, ...change.doc.data() };
          if (change.type === "added") {
            setOrders(prev => prev.find(o=>o.id===data.id) ? prev : [data,...prev]);
          }
          if (change.type === "modified") {
            setOrders(prev => prev.map(o=>o.id===data.id?data:o));
          }
          if (change.type === "removed") {
            setOrders(prev => prev.filter(o=>o.id!==data.id));
          }
        });
      }
    }, (err) => {
      setOrdersDbError(err.message);
    });
    return () => unsub();
  },[]);

  const handleOrder  = async (order) => {
    try {
      const docRef = await addDoc(collection(db, "orders"), order);
      const newOrder = { id: docRef.id, ...order };
      setOrders(prev => {
        if (prev.find(o => o.id === newOrder.id)) return prev;
        return [newOrder, ...prev];
      });
    } catch(e) {
      setOrdersDbError("Erreur insert: " + e.message);
    }
  };

  const handleDelete = async (id) => {
    try {
      await cancelOrderAdmin(id);
      // Marquer localement comme annulée (ne pas supprimer de la liste)
      setOrders(prev => prev.map(o => o.id===id ? {...o, status:"cancelled"} : o));
    } catch(e) {
      alert("Erreur : " + e.message);
    }
  };

  const handleUpdateStatus = async (id, status) => {
    try {
      await updateOrderStatus(id, { status });
      setOrders(prev => prev.map(o => o.id===id ? {...o, status} : o));
    } catch(e) { alert("Erreur: " + e.message); }
  };
  // ── Auto-livraison : marque "delivered" 1 min après l'heure configurée ──
  const ordersRef = React.useRef(orders);
  React.useEffect(() => { ordersRef.current = orders; }, [orders]);
  const handleUpdateStatusRef = React.useRef(handleUpdateStatus);
  React.useEffect(() => { handleUpdateStatusRef.current = handleUpdateStatus; }, [handleUpdateStatus]);

  React.useEffect(() => {
    const autoDeliver = async () => {
      const now = new Date();
      for (const o of ordersRef.current) {
        if (o.status !== "pending" || !o.delivery_time || !o.date) continue;
        const [yr, mo, dy] = (o.date || "").split("-").map(Number);
        const [h, m]       = (o.delivery_time || "").split(":").map(Number);
        if (isNaN(h) || isNaN(m) || isNaN(yr)) continue;
        const deliverAt = new Date(yr, mo - 1, dy, h, m + 1, 0); // +1 min
        if (now >= deliverAt) {
          try { await handleUpdateStatusRef.current(o.id, "delivered"); } catch(_) {}
        }
      }
    };
    autoDeliver(); // check immediately on mount
    const iv = setInterval(autoDeliver, 60_000); // then every minute
    return () => clearInterval(iv);
  }, []); // run once, reads via refs

  const handleSave = async (lib, assign, svc, hor, app) => {
    setMenuLib(lib); setDayAssign(assign); setServices(svc);
    if (hor) setHoraires(hor);
    if (app) setAppConfig(app);
    await setConfig({ menu_lib: lib, day_assign: assign, horaires: hor ?? horaires, apparence: app ?? appConfig });
  };

  if(!loaded) return (
    <div className="min-h-screen flex items-center justify-center" style={{background:"var(--bg)"}}>
      <div className="text-center"><div className="text-4xl animate-pulse mb-2">🍽️</div><p className="text-gray-500 text-sm">Chargement…</p></div>
    </div>
  );

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=DM+Sans:wght@300;400;500;600;700&display=swap');
        :root{
          --bg:#f8f6f2;--card:#ffffff;--border:#e5e0d8;
          --gold:${appConfig.couleur_principale||"#c8920a"};--accent:#2d6a4f;--amber:#b45309;
          --cream:#1a1410;--muted:#8a7a68;--soft:#f0ebe2;
          --font-display:'Playfair Display',serif;--font-body:'DM Sans',sans-serif;
          --shadow:0 1px 4px rgba(0,0,0,.08);
        }
        *{font-family:var(--font-body);box-sizing:border-box;}
        body{background:var(--bg);}
        select option{background:#ffffff;color:#1a1410;}
        table{border-collapse:collapse;}
        thead th{background:var(--gold);color:#fff;padding:6px 10px;font-size:12px;}
        tbody td{padding:6px 10px;font-size:12px;border-bottom:1px solid var(--border);}
      `}</style>
      {page==="client" && (
        <ClientPage
          menuLib={menuLib}
          dayAssign={dayAssign}
          services={services}
          orders={orders}
          horaires={horaires}
          appConfig={appConfig}
          onOrder={handleOrder}
          onUpdateStatus={handleUpdateStatus}
          onSecretAdmin={(role)=>{
            if (role==="admin")  navigateTo("admin");
            if (role==="caisse") navigateTo("caisse");
          }}
        />
      )}
      {page==="admin" && (
        <AdminPage
          menuLib={menuLib}
          dayAssign={dayAssign}
          services={services}
          orders={orders}
          horaires={horaires}
          appConfig={appConfig}
          ordersDbError={ordersDbError}
          onSaveConfig={handleSave}
          onDeleteOrder={handleDelete}
          onBack={()=>navigateTo("client")}
        />
      )}
      {page==="caisse" && (
        <CaissePage
          orders={orders}
          services={services}
          menuLib={menuLib}
          onUpdateStatus={handleUpdateStatus}
          onBack={()=>navigateTo("client")}
        />
      )}
    </>
  );
}

export default App;
