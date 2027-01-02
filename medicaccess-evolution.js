(function () {
  "use strict";
  const loaded = {};
  function loadScript(src, key) {
    if (loaded[key]) return loaded[key];
    loaded[key] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = resolve; s.onerror = () => reject(new Error("Chargement impossible : " + src));
      document.head.appendChild(s);
    });
    return loaded[key];
  }
  function el(tag, attrs, html) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k,v]) => node.setAttribute(k, v));
    if (html !== undefined) node.innerHTML = html;
    return node;
  }
  function uuidOk(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || "").trim());
  }
  function makeQr(target, id) {
    if (!target) return;
    target.innerHTML = "";
    if (!window.QRCode) { target.textContent = "QR indisponible"; return; }
    new QRCode(target, { text: String(id), width: 156, height: 156, colorDark: "#142b45", colorLight: "#ffffff", correctLevel: QRCode.CorrectLevel.M });
  }
  async function refreshFamily(box) {
    if (!window.currentUser && typeof currentUser === "undefined") return;
    const uid = currentUser.id;
    const [patientsResult, linksResult] = await Promise.all([
      supabaseClient.from("patients").select("id,display_name,date_of_birth,sex,created_by,linked_user_id").eq("created_by", uid),
      supabaseClient.from("patient_guardians").select("patient_id,status,relationship").eq("guardian_user_id", uid)
    ]);
    if (patientsResult.error || linksResult.error) {
      box.innerHTML = "<p class='notice'>Chargement familial impossible : " + esc((patientsResult.error || linksResult.error).message) + "</p>";
      return;
    }
    const people = (patientsResult.data || []).filter(p => p.id !== uid);
    const links = new Map((linksResult.data || []).map(x => [x.patient_id, x]));
    if (!people.length) {
      box.innerHTML = "<p class='empty'>Aucun profil enfant ou dépendant créé pour le moment.</p>";
      return;
    }
    box.innerHTML = people.map(p => {
      const link = links.get(p.id);
      const status = link ? link.status : "relation à confirmer";
      return "<div class='item'><b>" + esc(p.display_name) + "</b><p class='muted'>" + esc(p.date_of_birth || "Date de naissance non renseignée") + " · " + esc(status) + "</p><p class='muted' style='overflow-wrap:anywhere'>" + esc(p.id) + "</p><div id='family-qr-" + p.id + "' style='width:160px;min-height:160px;margin:10px auto'></div></div>";
    }).join("");
    people.forEach(p => makeQr(document.getElementById("family-qr-" + p.id), p.id));
  }
  async function addFamilyProfile(event, box) {
    event.preventDefault();
    const f = new FormData(event.target);
    const name = String(f.get("name") || "").trim();
    const relationship = String(f.get("relationship") || "").trim();
    if (!name || !relationship) return;
    const result = await supabaseClient.from("patients").insert({
      display_name: name,
      date_of_birth: f.get("dob") || null,
      sex: f.get("sex") || null,
      created_by: currentUser.id,
      linked_user_id: null
    }).select("id").single();
    if (result.error) { alert("Création impossible : " + result.error.message); return; }
    const link = await supabaseClient.from("patient_guardians").insert({
      patient_id: result.data.id,
      guardian_user_id: currentUser.id,
      relationship,
      created_by: currentUser.id
    });
    if (link.error) { alert("Profil créé, mais liaison responsable impossible : " + link.error.message); return; }
    alert("Profil familial créé. Le QR code est basé sur son UUID. La relation est en attente de vérification.");
    event.target.reset();
    await refreshFamily(box);
  }
  async function linkExistingFamily(event, box) {
    event.preventDefault();
    const f = new FormData(event.target);
    const id = String(f.get("patient_id") || "").trim();
    const relationship = String(f.get("relationship") || "").trim();
    if (!uuidOk(id)) { alert("UUID invalide."); return; }
    const result = await supabaseClient.from("patient_guardians").insert({
      patient_id: id, guardian_user_id: currentUser.id, relationship, created_by: currentUser.id
    });
    if (result.error) { alert("Demande de liaison impossible : " + result.error.message); return; }
    alert("Demande de liaison envoyée. Elle devra être vérifiée.");
    event.target.reset();
    await refreshFamily(box);
  }
  async function refreshFamilyRequests(box, patientIds) {
    if (!patientIds.length) { box.innerHTML = "<p class='empty'>Aucune demande.</p>"; return; }
    const r = await supabaseClient.from("access_requests")
      .select("id,patient_id,professional_id,status,requested_at")
      .in("patient_id", patientIds).order("requested_at", {ascending:false});
    if (r.error) { box.textContent = r.error.message; return; }
    box.innerHTML = (r.data || []).map(x =>
      "<div class='item'><b>" + esc(x.patient_id) + "</b><p class='muted'>Professionnel : " + esc(x.professional_id) + "</p><span class='badge'>" + esc(x.status) + "</span>" +
      (x.status === "pending" ? "<div class='actions'><button class='btn green small' data-family-accept='" + x.id + "'>Accepter</button><button class='btn danger small' data-family-reject='" + x.id + "'>Refuser</button></div>" : "") +
      (x.status === "approved" ? "<button class='btn danger small' data-family-revoke='" + x.id + "'>Révoquer</button>" : "") + "</div>"
    ).join("") || "<p class='empty'>Aucune demande pour vos profils familiaux.</p>";
    box.querySelectorAll("[data-family-accept],[data-family-reject],[data-family-revoke]").forEach(button => {
      button.addEventListener("click", async () => {
        const status = button.hasAttribute("data-family-accept") ? "approved" : button.hasAttribute("data-family-reject") ? "rejected" : "revoked";
        const id = button.getAttribute("data-family-accept") || button.getAttribute("data-family-reject") || button.getAttribute("data-family-revoke");
        const updated = await supabaseClient.from("access_requests").update({status}).eq("id", id);
        if (updated.error) { alert("Modification impossible : " + updated.error.message); return; }
        await refreshFamilyRequests(box, patientIds);
      });
    });
  }
  function enhancePatient() {
    if (!currentUser || currentUser.role !== "patient") return;
    const profile = document.getElementById("patient-profile");
    if (!profile) return;
    if (!document.getElementById("medicaccess-own-qr")) {
      const qrCard = el("div", {id:"medicaccess-own-qr", class:"card"}, "<h3>Mon QR code patient</h3><p class='muted'>Présentez ce code au professionnel. Il contient uniquement votre UUID.</p><div id='medicaccess-own-qr-image' style='width:170px;min-height:170px;margin:12px auto'></div><p class='notice'>Le scan identifie le dossier. Il ne donne aucun accès automatique aux données médicales.</p>");
      profile.appendChild(qrCard);
      makeQr(document.getElementById("medicaccess-own-qr-image"), currentUser.id);
    }
    if (!document.getElementById("medicaccess-family")) {
      const card = el("div", {id:"medicaccess-family", class:"card"}, "<h3>Profils familiaux</h3><p class='muted'>Chaque enfant ou personne à charge possède son propre dossier et son propre QR code. La responsabilité doit être vérifiée avant de partager l’accès avec d’autres personnes.</p><form id='medicaccess-family-create'><label>Nom complet</label><input name='name' maxlength='140' required><label>Date de naissance</label><input name='dob' type='date'><label>Sexe</label><select name='sex'><option value=''>Non renseigné</option><option value='female'>Féminin</option><option value='male'>Masculin</option><option value='unknown'>Inconnu</option></select><label>Votre lien</label><select name='relationship' required><option value=''>Choisir…</option><option>Parent</option><option>Tuteur légal</option><option>Responsable</option></select><button class='btn'>Créer un profil familial</button></form><hr style='border:0;border-top:1px solid #e4eaf1;margin:18px 0'><h3>Relier un profil existant</h3><form id='medicaccess-family-link'><label>UUID du patient</label><input name='patient_id' required><label>Lien avec le patient</label><input name='relationship' required maxlength='60'><button class='btn secondary'>Envoyer une demande de liaison</button></form><div id='medicaccess-family-list'></div><h3 style='margin-top:18px'>Demandes d’accès aux profils familiaux</h3><div id='medicaccess-family-requests'></div>");
      profile.insertAdjacentElement("afterend", card);
      const list = document.getElementById("medicaccess-family-list");
      document.getElementById("medicaccess-family-create").addEventListener("submit", e => addFamilyProfile(e, list));
      document.getElementById("medicaccess-family-link").addEventListener("submit", e => linkExistingFamily(e, list));
      refreshFamily(list);
      supabaseClient.from("patients").select("id").eq("created_by", currentUser.id).then(async r => {
        const ids = (r.data || []).map(x => x.id);
        await refreshFamilyRequests(document.getElementById("medicaccess-family-requests"), ids);
      });
    }
  }
  async function startScanner(button, area, status) {
    if (!window.Html5Qrcode) { status.textContent = "Lecteur QR indisponible. Vérifiez la connexion."; return; }
    button.disabled = true;
    try {
      const scanner = new Html5Qrcode(area.id);
      status.textContent = "Ouverture de la caméra…";
      await scanner.start({facingMode:"environment"}, {fps:10, qrbox:{width:230,height:230}}, async decoded => {
        await scanner.stop().catch(() => {});
        status.textContent = "QR détecté. Envoi de la demande…";
        const id = String(decoded || "").trim();
        if (!uuidOk(id)) { status.textContent = "Le QR ne contient pas un UUID patient valide."; button.disabled = false; return; }
        const result = await supabaseClient.from("access_requests").insert({patient_id:id});
        if (result.error) status.textContent = "Demande impossible : " + result.error.message;
        else { status.textContent = "Demande envoyée. Le patient ou son responsable doit l’accepter."; await renderProfessionalGate(); }
        button.disabled = false;
      }, () => {});
    } catch (error) {
      status.textContent = "Caméra indisponible : " + (error && error.message ? error.message : "autorisation refusée ou non prise en charge");
      button.disabled = false;
    }
  }
  function enhanceProfessional() {
    if (!currentUser || !["doctor","nurse","lab"].includes(currentUser.role)) return;
    const card = document.getElementById("professional-request");
    if (!card || document.getElementById("medicaccess-scan-button")) return;
    const button = el("button", {id:"medicaccess-scan-button",type:"button",class:"btn secondary"}, "Scanner le QR code patient");
    const area = el("div", {id:"medicaccess-qr-reader",style:"width:100%;max-width:420px;margin-top:12px"});
    const status = el("p", {id:"medicaccess-qr-status",class:"muted"});
    button.addEventListener("click", () => startScanner(button, area, status));
    card.append(button, area, status);
  }
  async function enhanceAdmin() {
    if (!currentUser || currentUser.role !== "admin") return;
    const page = document.getElementById("page");
    if (!page || document.getElementById("medicaccess-guardian-review")) return;
    const card = el("div", {id:"medicaccess-guardian-review",class:"card"}, "<h3>Vérification des responsables familiaux</h3><div id='medicaccess-guardian-list'>Chargement…</div>");
    page.appendChild(card);
    const list = document.getElementById("medicaccess-guardian-list");
    const r = await supabaseClient.from("patient_guardians").select("id,patient_id,guardian_user_id,relationship,created_at").eq("status","pending").order("created_at",{ascending:false});
    if (r.error) { list.textContent = r.error.message; return; }
    list.innerHTML = (r.data || []).map(x => "<div class='item'><b>Patient : " + esc(x.patient_id) + "</b><p>Responsable : " + esc(x.guardian_user_id) + "</p><p>Lien déclaré : " + esc(x.relationship) + "</p><div class='actions'><button class='btn green small' data-guardian-approve='" + x.id + "'>Vérifier</button><button class='btn danger small' data-guardian-reject='" + x.id + "'>Refuser</button></div></div>").join("") || "<p class='empty'>Aucune demande en attente.</p>";
    list.querySelectorAll("[data-guardian-approve],[data-guardian-reject]").forEach(button => button.addEventListener("click", async () => {
      const approve = button.hasAttribute("data-guardian-approve");
      const id = button.getAttribute("data-guardian-approve") || button.getAttribute("data-guardian-reject");
      const patch = approve ? {status:"verified",verified_by:currentUser.id,verified_at:new Date().toISOString()} : {status:"rejected",verified_by:currentUser.id};
      const updated = await supabaseClient.from("patient_guardians").update(patch).eq("id",id);
      if (updated.error) { alert("Mise à jour impossible : " + updated.error.message); return; }
      await enhanceAdminRefresh(list);
    }));
  }
  async function enhanceAdminRefresh(list) {
    const r = await supabaseClient.from("patient_guardians").select("id,patient_id,guardian_user_id,relationship,created_at").eq("status","pending").order("created_at",{ascending:false});
    if (r.error) { list.textContent = r.error.message; return; }
    list.innerHTML = (r.data || []).map(x => "<div class='item'><b>Patient : " + esc(x.patient_id) + "</b><p>Responsable : " + esc(x.guardian_user_id) + "</p><p>Lien déclaré : " + esc(x.relationship) + "</p><div class='actions'><button class='btn green small' data-guardian-approve='" + x.id + "'>Vérifier</button><button class='btn danger small' data-guardian-reject='" + x.id + "'>Refuser</button></div></div>").join("") || "<p class='empty'>Aucune demande en attente.</p>";
    list.querySelectorAll("[data-guardian-approve],[data-guardian-reject]").forEach(button => button.addEventListener("click", async () => {
      const approve = button.hasAttribute("data-guardian-approve");
      const id = button.getAttribute("data-guardian-approve") || button.getAttribute("data-guardian-reject");
      const patch = approve ? {status:"verified",verified_by:currentUser.id,verified_at:new Date().toISOString()} : {status:"rejected",verified_by:currentUser.id};
      const updated = await supabaseClient.from("patient_guardians").update(patch).eq("id",id);
      if (updated.error) { alert("Mise à jour impossible : " + updated.error.message); return; }
      await enhanceAdminRefresh(list);
    }));
  }
  async function enhance() {
    try {
      await Promise.all([
        loadScript("https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js","qr"),
        loadScript("https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js","scanner")
      ]);
    } catch (e) { /* Les écrans restent utilisables sans ces bibliothèques. */ }
    const app = document.getElementById("app");
    if (!app) return;
    const observer = new MutationObserver(() => {
      if (typeof currentUser === "undefined" || !currentUser) return;
      if (currentUser.role === "patient") enhancePatient();
      else if (["doctor","nurse","lab"].includes(currentUser.role)) enhanceProfessional();
      else if (currentUser.role === "admin") enhanceAdmin();
    });
    observer.observe(app,{childList:true,subtree:true});
    if (currentUser) {
      if (currentUser.role === "patient") enhancePatient();
      else if (["doctor","nurse","lab"].includes(currentUser.role)) enhanceProfessional();
      else if (currentUser.role === "admin") enhanceAdmin();
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",enhance);
  else enhance();
})();