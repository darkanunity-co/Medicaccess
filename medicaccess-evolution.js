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

  function disclosure(node, title, open=false) {
    if (!node || node.dataset.disclosureWrapped === "1") return node;
    const details = document.createElement("details");
    details.className = "card medic-disclosure";
    if (open) details.open = true;
    const summary = document.createElement("summary");
    summary.className = "medic-disclosure-title";
    summary.textContent = title;
    node.dataset.disclosureWrapped = "1";
    details.append(summary, node);
    return details;
  }

  function addPatientSettings(profile) {
    if (document.getElementById("medicaccess-personal-settings")) return;
    const settings = el("details", {id:"medicaccess-personal-settings",class:"card medic-disclosure"},
      "<summary class='medic-disclosure-title'>Mes informations personnelles <span class='muted'>Modifier</span></summary>" +
      "<p class='muted'>Ces informations servent à identifier et contacter le patient. Elles ne remplacent pas les données médicales.</p>" +
      "<form id='medicaccess-personal-form'>" +
      "<label>Nom complet</label><input name='display_name' maxlength='140' required value='" + esc(profile.display_name || currentUser.name || "") + "'>" +
      "<label>Numéro de téléphone</label><input name='phone' type='tel' inputmode='tel' autocomplete='tel' maxlength='30' value='" + esc(profile.phone || "") + "' placeholder='Ex. +237 …'>" +
      "<label>Date de naissance</label><input name='date_of_birth' type='date' value='" + esc(profile.date_of_birth || "") + "'>" +
      "<label>Sexe</label><select name='sex'><option value=''>Non renseigné</option><option value='female' " + (profile.sex === "female" ? "selected" : "") + ">Féminin</option><option value='male' " + (profile.sex === "male" ? "selected" : "") + ">Masculin</option><option value='unknown' " + (profile.sex === "unknown" ? "selected" : "") + ">Préfère ne pas préciser</option></select>" +
      "<label>Adresse e-mail du compte</label><input value='" + esc(currentUser.email || "") + "' readonly>" +
      "<button class='btn' type='submit'>Enregistrer mes informations</button><p id='medicaccess-personal-status' class='muted' aria-live='polite'></p></form>");
    const profileCard = document.getElementById("patient-profile");
    if (profileCard) profileCard.insertAdjacentElement("afterend", settings);
    const form = document.getElementById("medicaccess-personal-form");
    form?.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector("button[type='submit'],button:not([type])");
      const status = document.getElementById("medicaccess-personal-status");
      const f = new FormData(form);
      const displayName = String(f.get("display_name") || "").trim();
      const phone = String(f.get("phone") || "").trim();
      const dateOfBirth = String(f.get("date_of_birth") || "") || null;
      const sex = String(f.get("sex") || "") || null;
      if (!displayName) { status.textContent = "Le nom complet est obligatoire."; return; }
      if (button) { button.disabled = true; button.textContent = "Enregistrement…"; }
      const profileUpdate = await supabaseClient.from("profiles").update({display_name:displayName}).eq("id",currentUser.id);
      if (profileUpdate.error) {
        status.textContent = "Mise à jour du nom impossible : " + profileUpdate.error.message;
        if (button) { button.disabled = false; button.textContent = "Enregistrer mes informations"; }
        return;
      }
      let patientUpdate = await supabaseClient.from("patient_profiles").update({phone,date_of_birth:dateOfBirth,sex}).eq("user_id",currentUser.id).select("user_id");
      if (!patientUpdate.error && (!patientUpdate.data || !patientUpdate.data.length)) {
        patientUpdate = await supabaseClient.from("patient_profiles").insert({user_id:currentUser.id,phone,date_of_birth:dateOfBirth,sex});
      }
      if (patientUpdate.error) {
        status.textContent = "Nom enregistré, mais profil patient incomplet : " + patientUpdate.error.message;
      } else {
        currentUser.name = displayName;
        const localPatient = (patients || []).find(p => p.id === currentUser.id);
        if (localPatient) { localPatient.name = displayName; localPatient.phone = phone; localPatient.birth = dateOfBirth || ""; localPatient.sex = sex || ""; }
        const heading = document.querySelector("#patient-profile p");
        if (heading) heading.textContent = "Bienvenue, " + displayName;
        status.textContent = "Informations personnelles enregistrées.";
      }
      if (button) { button.disabled = false; button.textContent = "Enregistrer mes informations"; }
    });
  }
  function enhancePatient() {
    if (!currentUser || currentUser.role !== "patient") return;
    const profile = document.getElementById("patient-profile");
    if (!profile) return;
    addPatientSettings({
      display_name: currentUser.name,
      phone: (patients || []).find(p => p.id === currentUser.id)?.phone || "",
      date_of_birth: (patients || []).find(p => p.id === currentUser.id)?.birth || "",
      sex: (patients || []).find(p => p.id === currentUser.id)?.sex || ""
    });
    if (!document.getElementById("medicaccess-own-qr")) {
      const qrCard = el("div", {id:"medicaccess-own-qr", class:"card"}, "<h3>Mon QR code patient</h3><p class='muted'>Présentez ce code au professionnel. Il contient uniquement votre UUID.</p><div id='medicaccess-own-qr-image' style='width:170px;min-height:170px;margin:12px auto'></div><p class='notice'>Le scan identifie le dossier. Il ne donne aucun accès automatique aux données médicales.</p>");
      profile.appendChild(disclosure(qrCard, "Mon QR code patient"));
      makeQr(document.getElementById("medicaccess-own-qr-image"), currentUser.id);
    }
    if (!document.getElementById("medicaccess-family")) {
      const card = el("div", {id:"medicaccess-family", class:"card"}, "<h3>Profils familiaux</h3><p class='muted'>Chaque enfant ou personne à charge possède son propre dossier et son propre QR code. La responsabilité doit être vérifiée avant de partager l’accès avec d’autres personnes.</p><form id='medicaccess-family-create'><label>Nom complet</label><input name='name' maxlength='140' required><label>Date de naissance</label><input name='dob' type='date'><label>Sexe</label><select name='sex'><option value=''>Non renseigné</option><option value='female'>Féminin</option><option value='male'>Masculin</option><option value='unknown'>Inconnu</option></select><label>Votre lien</label><select name='relationship' required><option value=''>Choisir…</option><option>Parent</option><option>Tuteur légal</option><option>Responsable</option></select><button class='btn'>Créer un profil familial</button></form><hr style='border:0;border-top:1px solid #e4eaf1;margin:18px 0'><h3>Relier un profil existant</h3><form id='medicaccess-family-link'><label>UUID du patient</label><input name='patient_id' required><label>Lien avec le patient</label><input name='relationship' required maxlength='60'><button class='btn secondary'>Envoyer une demande de liaison</button></form><div id='medicaccess-family-list'></div><h3 style='margin-top:18px'>Demandes d’accès aux profils familiaux</h3><div id='medicaccess-family-requests'></div>");
      profile.insertAdjacentElement("afterend", disclosure(card, "Profils familiaux et responsables"));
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
        const result = await supabaseClient.from("access_requests").insert({patient_id:id,professional_id:currentUser.id});
        if (result.error) status.textContent = "Demande impossible : " + result.error.message;
        else { status.textContent = "Demande envoyée. Le patient ou son responsable doit l’accepter."; await renderProfessionalGate(); }
        button.disabled = false;
      }, () => {});
    } catch (error) {
      status.textContent = "Caméra indisponible : " + (error && error.message ? error.message : "autorisation refusée ou non prise en charge");
      button.disabled = false;
    }
  }

  function collapseProfessionalForm(form, title) {
    if (!form || form.closest(".medic-form-disclosure")) return;
    const details = document.createElement("details");
    details.className = "medic-form-disclosure";
    const summary = document.createElement("summary");
    summary.textContent = title || "Saisir les informations";
    form.parentNode.insertBefore(details, form);
    details.append(summary, form);
  }
  function enhanceProfessional() {
    if (!currentUser || !["doctor","nurse","lab"].includes(currentUser.role)) return;
    const card = document.getElementById("professional-request");
    if (!card || document.getElementById("medicaccess-scan-button")) return;
    const requestForm = card.querySelector("form");
    collapseProfessionalForm(requestForm, "Saisir l’UUID du patient");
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

  function dateLabel(value) {
    if (!value) return "Date non renseignée";
    const d = new Date(value);
    return isNaN(d.getTime()) ? esc(value) : d.toLocaleString("fr-FR");
  }
  function renderPhaseTwoRows(rows, title, fields) {
    if (!rows || !rows.length) return "<p class='empty'>Aucune donnée enregistrée.</p>";
    return rows.map(row => "<div class='item'><b>" + esc(fields.title(row)) + "</b>" +
      fields.lines(row).map(line => "<p>" + line + "</p>").join("") +
      "</div>").join("");
  }
  async function enhancePatientMedicalModules() {
    if (!currentUser || currentUser.role !== "patient" || document.getElementById("medicaccess-patient-phase-two")) return;
    const familyCard = document.getElementById("medicaccess-family");
    if (!familyCard) return;
    const card = el("div",{id:"medicaccess-patient-phase-two",class:"card"},"<h3>Historique médical complémentaire</h3><p class='muted'>Chargement des rubriques médicales…</p>");
    familyCard.insertAdjacentElement("afterend",disclosure(card,"Historique médical complémentaire"));
    const patientResult = await supabaseClient.from("patients").select("id,display_name").eq("created_by",currentUser.id);
    if (patientResult.error) return;
    const ids = (patientResult.data || []).map(x => x.id);
    if (!ids.includes(currentUser.id)) ids.push(currentUser.id);
    const names = new Map((patientResult.data || []).map(x => [x.id,x.display_name]));
    const tables = await Promise.all([
      supabaseClient.from("vaccinations").select("patient_id,vaccine_name,dose,administered_at,next_due_at").in("patient_id",ids).order("administered_at",{ascending:false}),
      supabaseClient.from("hospitalizations").select("patient_id,facility_name,admission_at,discharge_at,reason,diagnosis,summary").in("patient_id",ids).order("admission_at",{ascending:false}),
      supabaseClient.from("medical_imaging").select("patient_id,modality,body_region,performed_at,report").in("patient_id",ids).order("performed_at",{ascending:false}),
      supabaseClient.from("medical_documents").select("patient_id,document_type,title,document_date,notes").in("patient_id",ids).order("created_at",{ascending:false}),
      supabaseClient.from("medical_procedures").select("patient_id,procedure_name,performed_at,indication,outcome").in("patient_id",ids).order("performed_at",{ascending:false})
    ]);
    const errors = tables.filter(x => x.error);
    card.innerHTML = "<h3>Historique médical complémentaire</h3><p class='muted'>Vaccinations, hospitalisations, imagerie, documents et actes médicaux associés à vos dossiers familiaux.</p>";
    const labels = ["Vaccinations","Hospitalisations","Imagerie médicale","Documents médicaux","Actes médicaux"];
    if (errors.length) card.innerHTML += "<p class='notice'>Certaines rubriques n’ont pas pu être chargées : " + esc(errors[0].error.message) + "</p>";
    const configs = [
      {title:r=>r.vaccine_name,lines:r=>["Dose : "+esc(r.dose||"Non renseignée"),"Date : "+dateLabel(r.administered_at),"Prochain rappel : "+dateLabel(r.next_due_at)]},
      {title:r=>r.reason,lines:r=>["Établissement : "+esc(r.facility_name||"Non renseigné"),"Admission : "+dateLabel(r.admission_at),"Sortie : "+dateLabel(r.discharge_at),"Diagnostic : "+esc(r.diagnosis||"Non renseigné")]},
      {title:r=>r.modality+" · "+(r.body_region||"Zone non précisée"),lines:r=>["Date : "+dateLabel(r.performed_at),"Compte rendu : "+esc(r.report||"Non renseigné")]},
      {title:r=>r.title,lines:r=>["Type : "+esc(r.document_type),"Date : "+dateLabel(r.document_date),"Note : "+esc(r.notes||"")]},
      {title:r=>r.procedure_name,lines:r=>["Date : "+dateLabel(r.performed_at),"Indication : "+esc(r.indication||"Non renseignée"),"Résultat : "+esc(r.outcome||"Non renseigné")]}
    ];
    tables.forEach((result,i) => {
      card.innerHTML += "<h3 style='margin-top:18px'>" + labels[i] + "</h3>" +
        renderPhaseTwoRows(result.data || [],labels[i],{
          title:r=>(names.get(r.patient_id)||"Patient")+" · "+configs[i].title(r),
          lines:configs[i].lines
        });
    });
  }
  async function enhanceProfessionalMedicalModules() {
    if (!currentUser || !["doctor","nurse","lab"].includes(currentUser.role)) return;
    const root = document.getElementById("professionalRecord");
    if (!root || !root.textContent.trim() || document.getElementById("medicaccess-professional-phase-two")) return;
    const match = root.textContent.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
    if (!match) return;
    const patientId = match[0];
    root.querySelectorAll("form").forEach(form => {
      const heading = form.previousElementSibling;
      const title = heading && /^H[23]$/.test(heading.tagName) ? heading.textContent.trim() : "Saisir les informations";
      if (heading && /^H[23]$/.test(heading.tagName)) heading.remove();
      collapseProfessionalForm(form, title);
    });
    const roles = currentUser.role;
    const card = el("div",{id:"medicaccess-professional-phase-two",class:"card"},"<h3>Modules médicaux complémentaires</h3><p class='muted'>Les ajouts sont soumis aux autorisations professionnelles et à l’accord d’accès déjà accordé par le patient.</p><div id='medicaccess-phase-two-list'>Chargement…</div>");
    root.appendChild(card);
    async function refresh() {
      const [vacc, hosp, imaging, docs, procedures] = await Promise.all([
        supabaseClient.from("vaccinations").select("vaccine_name,dose,administered_at,next_due_at").eq("patient_id",patientId).order("administered_at",{ascending:false}),
        supabaseClient.from("hospitalizations").select("facility_name,admission_at,discharge_at,reason,diagnosis,summary").eq("patient_id",patientId).order("admission_at",{ascending:false}),
        supabaseClient.from("medical_imaging").select("modality,body_region,performed_at,report").eq("patient_id",patientId).order("performed_at",{ascending:false}),
        supabaseClient.from("medical_documents").select("document_type,title,document_date,notes").eq("patient_id",patientId).order("created_at",{ascending:false}),
        supabaseClient.from("medical_procedures").select("procedure_name,performed_at,indication,outcome").eq("patient_id",patientId).order("performed_at",{ascending:false})
      ]);
      const target = document.getElementById("medicaccess-phase-two-list");
      if (!target) return;
      const results=[vacc,hosp,imaging,docs,procedures];
      const names=["Vaccinations","Hospitalisations","Imagerie","Documents médicaux","Actes médicaux"];
      const configs=[
        {title:r=>r.vaccine_name,lines:r=>["Dose : "+esc(r.dose||"Non renseignée"),"Date : "+dateLabel(r.administered_at),"Rappel : "+dateLabel(r.next_due_at)]},
        {title:r=>r.reason,lines:r=>["Établissement : "+esc(r.facility_name||"Non renseigné"),"Admission : "+dateLabel(r.admission_at),"Sortie : "+dateLabel(r.discharge_at),"Diagnostic : "+esc(r.diagnosis||"")]},
        {title:r=>r.modality+" · "+(r.body_region||"Zone non précisée"),lines:r=>["Date : "+dateLabel(r.performed_at),"Compte rendu : "+esc(r.report||"")]},
        {title:r=>r.title,lines:r=>["Type : "+esc(r.document_type),"Date : "+dateLabel(r.document_date),"Note : "+esc(r.notes||"")]},
        {title:r=>r.procedure_name,lines:r=>["Date : "+dateLabel(r.performed_at),"Indication : "+esc(r.indication||""),"Résultat : "+esc(r.outcome||"")]}
      ];
      target.innerHTML=results.map((r,i)=>"<h3 style='margin-top:16px'>"+names[i]+"</h3>"+(r.error?"<p class='notice'>"+esc(r.error.message)+"</p>":renderPhaseTwoRows(r.data||[],names[i],configs[i]))).join("");
    }
    let forms="";
    if (roles==="doctor" || roles==="nurse") {
      forms += "<h3>Ajouter une vaccination</h3><form id='medicaccess-vacc-form'><label>Vaccin</label><input name='vaccine_name' required><label>Dose</label><input name='dose'><label>Date d’administration</label><input name='administered_at' type='date' required><label>Prochain rappel</label><input name='next_due_at' type='date'><label>Lot</label><input name='batch_number'><label>Note</label><textarea name='notes'></textarea><button class='btn'>Enregistrer la vaccination</button></form>";
      forms += "<h3 style='margin-top:20px'>Ajouter une hospitalisation</h3><form id='medicaccess-hosp-form'><label>Établissement</label><input name='facility_name'><label>Motif</label><input name='reason' required><label>Admission</label><input name='admission_at' type='datetime-local' required><label>Sortie</label><input name='discharge_at' type='datetime-local'><label>Diagnostic</label><textarea name='diagnosis'></textarea><label>Résumé</label><textarea name='summary'></textarea><button class='btn'>Enregistrer l’hospitalisation</button></form>";
      forms += "<h3 style='margin-top:20px'>Ajouter un acte médical</h3><form id='medicaccess-procedure-form'><label>Acte</label><input name='procedure_name' required><label>Date</label><input name='performed_at' type='datetime-local' required><label>Indication</label><textarea name='indication'></textarea><label>Résultat</label><textarea name='outcome'></textarea><button class='btn'>Enregistrer l’acte</button></form>";
    }
    if (roles==="doctor" || roles==="lab") {
      forms += "<h3 style='margin-top:20px'>Ajouter une imagerie</h3><form id='medicaccess-imaging-form'><label>Modalité</label><select name='modality' required><option value=''>Choisir…</option><option>Radiographie</option><option>Échographie</option><option>Scanner</option><option>IRM</option><option>Autre</option></select><label>Zone examinée</label><input name='body_region'><label>Date</label><input name='performed_at' type='datetime-local' required><label>Compte rendu</label><textarea name='report'></textarea><button class='btn'>Enregistrer l’imagerie</button></form>";
    }
    forms += "<p class='notice'>Le stockage et le téléversement des fichiers PDF/images ne sont pas encore activés. Aucun document ne doit être envoyé vers un stockage public.</p>";
    card.insertAdjacentHTML("beforeend",forms);
    card.querySelectorAll("form").forEach(form => {
      const heading = form.previousElementSibling;
      const title = heading && /^H[23]$/.test(heading.tagName) ? heading.textContent.trim() : "Ajouter une information";
      if (heading && /^H[23]$/.test(heading.tagName)) heading.remove();
      const details = document.createElement("details");
      details.className = "medic-form-disclosure";
      const summary = document.createElement("summary");
      summary.textContent = title;
      form.parentNode.insertBefore(details, form);
      details.append(summary, form);
    });
    const bind = (id, table, build) => {
      const form=document.getElementById(id);
      if (!form) return;
      form.addEventListener("submit",async event=>{
        event.preventDefault();
        const values=new FormData(form);
        const row=build(values);
        const result=await supabaseClient.from(table).insert(row);
        if(result.error){alert("Enregistrement refusé : "+result.error.message);return;}
        form.reset();
        await refresh();
      });
    };
    bind("medicaccess-vacc-form","vaccinations",f=>({patient_id:patientId,professional_id:currentUser.id,vaccine_name:String(f.get("vaccine_name")),dose:String(f.get("dose")||"")||null,administered_at:f.get("administered_at"),next_due_at:f.get("next_due_at")||null,batch_number:String(f.get("batch_number")||"")||null,notes:String(f.get("notes")||"")||null}));
    bind("medicaccess-hosp-form","hospitalizations",f=>({patient_id:patientId,professional_id:currentUser.id,facility_name:String(f.get("facility_name")||"")||null,reason:String(f.get("reason")),admission_at:new Date(f.get("admission_at")).toISOString(),discharge_at:f.get("discharge_at")?new Date(f.get("discharge_at")).toISOString():null,diagnosis:String(f.get("diagnosis")||"")||null,summary:String(f.get("summary")||"")||null}));
    bind("medicaccess-imaging-form","medical_imaging",f=>({patient_id:patientId,professional_id:currentUser.id,modality:String(f.get("modality")),body_region:String(f.get("body_region")||"")||null,performed_at:new Date(f.get("performed_at")).toISOString(),report:String(f.get("report")||"")||null}));
    bind("medicaccess-procedure-form","medical_procedures",f=>({patient_id:patientId,professional_id:currentUser.id,procedure_name:String(f.get("procedure_name")),performed_at:new Date(f.get("performed_at")).toISOString(),indication:String(f.get("indication")||"")||null,outcome:String(f.get("outcome")||"")||null}));
    await refresh();
  }


  const appearanceKey="medicaccess_appearance_v1";
  const appearancePresets={ocean:{label:"Océan",primary:"#1676a8",dark:"#123653",text:"#17324a",bg:"#eaf3f8",surface:"#ffffff",soft:"#dcecf5",border:"#cbdde8"},forest:{label:"Forêt",primary:"#287a61",dark:"#173d32",text:"#18392f",bg:"#edf4ef",surface:"#ffffff",soft:"#dceee4",border:"#d0e1d6"},lavender:{label:"Lavande",primary:"#7661a8",dark:"#342b4e",text:"#302844",bg:"#f1eef8",surface:"#ffffff",soft:"#e8e0f5",border:"#dcd4eb"},sunset:{label:"Terracotta",primary:"#b65c43",dark:"#4a3029",text:"#493129",bg:"#f7eee9",surface:"#fffaf7",soft:"#f4e2d8",border:"#ead5c9"},midnight:{label:"Nuit",primary:"#65a9df",dark:"#0b1726",text:"#e6eef8",bg:"#101b2a",surface:"#19283a",soft:"#263d55",border:"#344b63"}};
  function readAppearance(){try{return JSON.parse(localStorage.getItem(appearanceKey)||"{}")}catch(_){return {}}}
  function applyAppearance(c){
    const p=appearancePresets[c.preset]||appearancePresets.ocean,x=c.custom||{},r=document.documentElement;
    const text=x.primaryDark||p.text;
    r.style.setProperty("--primary",x.primary||p.primary);
    r.style.setProperty("--primary-dark",text);
    r.style.setProperty("--dark",text);
    r.style.setProperty("--bg",p.bg);
    r.style.setProperty("--white",p.surface);
    r.style.setProperty("--soft",p.soft);
    r.style.setProperty("--border",p.border);
    r.style.setProperty("--user-wallpaper",c.wallpaper?"url('"+c.wallpaper+"')":"none");
    r.dataset.medicTheme=c.preset||"ocean";
    let themeStyle=document.getElementById("medicaccess-theme-overrides");
    if(!themeStyle){themeStyle=document.createElement("style");themeStyle.id="medicaccess-theme-overrides";document.head.appendChild(themeStyle)}
    themeStyle.textContent=`
      body{background-color:var(--bg)!important;background-image:linear-gradient(color-mix(in srgb,var(--bg) 82%,transparent),color-mix(in srgb,var(--bg) 88%,transparent)),var(--user-wallpaper),radial-gradient(ellipse at 8% 4%,color-mix(in srgb,var(--primary) 15%,transparent),transparent 34rem)!important;background-attachment:fixed;background-size:cover;background-position:center;color:var(--dark)!important}
      #app,#page,#page *{color:inherit}
      #page>.card,#page>.medic-disclosure,#page>article,#page>section,.card:not(.hero),.stat,.item,.medic-disclosure,.medic-form-disclosure{background:var(--white)!important;color:var(--dark)!important;border-color:var(--border)!important}
      .card:not(.hero) h1,.card:not(.hero) h2,.card:not(.hero) h3,.card:not(.hero) p,.card:not(.hero) label,.card:not(.hero) small,.card:not(.hero) .muted,.stat,.stat p,.item,.item p,#page h2,#page h3,#page p,#page label{color:var(--dark)!important}
      .stat{background:linear-gradient(145deg,var(--white),var(--soft))!important}
      .stat strong{color:var(--primary)!important}
      .muted,.empty{color:var(--dark)!important;opacity:.76}
      input,select,textarea{background:var(--white)!important;color:var(--dark)!important;border-color:var(--border)!important;color-scheme:light}
      [data-medic-theme="midnight"] input,[data-medic-theme="midnight"] select,[data-medic-theme="midnight"] textarea{color-scheme:dark}
      .notice{background:var(--soft)!important;color:var(--dark)!important;border-color:var(--border)!important}
      .quick-nav{background:color-mix(in srgb,var(--bg) 94%,transparent)!important}
      .quick-nav a,nav button,.quick-nav button,nav a{background:var(--white)!important;color:var(--dark)!important;border-color:var(--border)!important}
      nav button.active{background:var(--primary)!important;color:#fff!important;border-color:var(--primary)!important}
      .medic-disclosure>.medic-disclosure-title,.medic-form-disclosure>summary{color:var(--dark)!important;border-color:var(--border)!important}
      .medic-disclosure>.medic-disclosure-title:after,.medic-form-disclosure>summary:after{color:var(--primary)!important}
      .medic-disclosure>.card{background:var(--white)!important;border-color:var(--border)!important}
      .medic-form-disclosure{background:var(--white)!important}
      .medic-theme-choice,.medic-appearance-panel{background:var(--white)!important;color:var(--dark)!important;border-color:var(--border)!important}
      .medic-upload-label{background:var(--soft)!important;color:var(--dark)!important}
      .hero{background:linear-gradient(118deg,var(--primary-dark),var(--primary),color-mix(in srgb,var(--primary) 65%,#55a9c8))!important;color:#fff!important}
      .hero h2,.hero p,.hero .badge,.hero-kicker{color:#fff!important}
      .btn.secondary{background:var(--soft)!important;color:var(--dark)!important}
      #medicaccess-appearance-button{border-color:var(--border)}
      @media(max-width:600px){header{display:flex;flex-wrap:wrap;gap:10px;align-items:center}header>div{min-width:0;flex:1 1 100%}header #medicaccess-appearance-button{margin-right:auto}header #logoutBtn{margin-left:auto}header .btn{max-width:100%;white-space:nowrap}}
    `;
    document.querySelectorAll("[data-theme-choice]").forEach(b=>b.classList.toggle("active",b.dataset.themeChoice===c.preset));
    const a=document.getElementById("medicaccess-primary-color"),d=document.getElementById("medicaccess-dark-color");
    if(a)a.value=x.primary||p.primary;if(d)d.value=text;
  }
  function contrastRatio(a,b){const lum=h=>{const rgb=h.replace("#","").match(/.{2}/g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4));return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]};const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
  function saveAppearance(c){try{localStorage.setItem(appearanceKey,JSON.stringify(c));applyAppearance(c);return true}catch(_){alert("Image trop volumineuse. Choisissez une image plus légère.");return false}}
  function openAppearancePanel(){let panel=document.getElementById("medicaccess-appearance-panel");if(!panel){panel=el("div",{id:"medicaccess-appearance-panel",class:"medic-appearance-backdrop",role:"dialog","aria-modal":"true"},"<section class='medic-appearance-panel'><div class='medic-appearance-head'><h2>Personnaliser l’interface</h2><button type='button' class='medic-appearance-close'>×</button></div><p class='muted'>Thèmes, couleurs et image de fond. L’image reste sur cet appareil.</p><h3>Thèmes prédéfinis</h3><div class='medic-theme-grid'>"+Object.entries(appearancePresets).map(([k,v])=>"<button type='button' class='medic-theme-choice' data-theme-choice='"+k+"'><span class='medic-theme-swatch' style='--swatch:"+v.primary+";--swatch-bg:"+v.bg+"'></span>"+v.label+"</button>").join("")+"</div><h3>Palette personnalisée</h3><div class='medic-color-grid'><label>Couleur principale<input id='medicaccess-primary-color' type='color'></label><label>Couleur des textes<input id='medicaccess-dark-color' type='color'></label></div><h3>Image de fond</h3><label class='medic-upload-label'>Choisir une image du téléphone<input id='medicaccess-wallpaper-file' type='file' accept='image/*'></label><p id='medicaccess-wallpaper-status' class='muted'>Image stockée localement, non envoyée à Supabase.</p><div class='medic-appearance-actions'><button type='button' class='btn secondary' id='medicaccess-wallpaper-remove'>Retirer l’image</button><button type='button' class='btn' id='medicaccess-appearance-save'>Enregistrer</button></div></section>");document.body.appendChild(panel);panel.querySelector(".medic-appearance-close").onclick=()=>panel.classList.remove("visible");panel.onclick=e=>{if(e.target===panel)panel.classList.remove("visible")};panel.querySelectorAll("[data-theme-choice]").forEach(b=>b.onclick=()=>{const c=readAppearance();c.preset=b.dataset.themeChoice;c.custom={};saveAppearance(c)});panel.querySelector("#medicaccess-wallpaper-file").onchange=e=>{const f=e.target.files&&e.target.files[0];if(!f)return;if(!f.type.startsWith("image/")){alert("Choisissez une image.");return}const img=new Image(),url=URL.createObjectURL(f);img.onload=()=>{const z=Math.min(1,1280/Math.max(img.width,img.height)),cv=document.createElement("canvas");cv.width=Math.round(img.width*z);cv.height=Math.round(img.height*z);cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);const c=readAppearance();c.wallpaper=cv.toDataURL("image/jpeg",.72);URL.revokeObjectURL(url);saveAppearance(c);panel.querySelector("#medicaccess-wallpaper-status").textContent="Image enregistrée sur cet appareil."};img.onerror=()=>{URL.revokeObjectURL(url)};img.src=url};panel.querySelector("#medicaccess-wallpaper-remove").onclick=()=>{const c=readAppearance();delete c.wallpaper;saveAppearance(c);panel.querySelector("#medicaccess-wallpaper-status").textContent="Image retirée."};panel.querySelector("#medicaccess-appearance-save").onclick=()=>{const c=readAppearance();c.custom={primary:panel.querySelector("#medicaccess-primary-color").value,primaryDark:panel.querySelector("#medicaccess-dark-color").value};const preset=appearancePresets[c.preset]||appearancePresets.ocean;if(contrastRatio(c.custom.primaryDark,preset.surface)<4.5){alert("Cette couleur de texte manque de contraste avec le fond du thème. Choisissez une couleur plus foncée ou plus claire.");return}saveAppearance(c);panel.classList.remove("visible")}}applyAppearance(readAppearance());panel.classList.add("visible")}
  function installAppearanceButton(){if(!currentUser||document.getElementById("medicaccess-appearance-button"))return;const h=document.querySelector("body>header");if(!h)return;const b=el("button",{id:"medicaccess-appearance-button",type:"button",class:"btn secondary"},"Apparence");b.onclick=openAppearancePanel;const logout=document.getElementById("logoutBtn");if(logout)logout.insertAdjacentElement("beforebegin",b);else h.appendChild(b)}

  function installMedicAccessLayout() {
    if (document.getElementById("medicaccess-layout-style")) return;
    const style = document.createElement("style");
    style.id = "medicaccess-layout-style";
    style.textContent = `
      .medic-disclosure{padding:0;overflow:hidden}
      :root{--user-wallpaper:none}
      body{background-image:linear-gradient(rgba(244,247,251,.76),rgba(244,247,251,.84)),var(--user-wallpaper),radial-gradient(ellipse at 8% 4%,rgba(91,166,218,.13),transparent 34rem);background-attachment:fixed;background-size:cover;background-position:center}
      #app{width:min(100%,1080px);margin-inline:auto}#page{width:100%;min-width:0}
      #page>.card,#page>.medic-disclosure,#page>section,#page>article{width:min(100%,820px);min-width:0;margin:0 auto 16px}
      .card,.medic-disclosure,.medic-form-disclosure{min-width:0;overflow-wrap:anywhere}
      .card p,.card label,.card h2,.card h3,.item{min-width:0;overflow-wrap:anywhere}
      .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))}
      .quick-nav,nav{display:flex;gap:9px;overflow-x:auto;overflow-y:hidden;max-width:100%;white-space:nowrap;scroll-snap-type:x proximity;overscroll-behavior-x:contain}
      .quick-nav a,nav button{flex:0 0 auto;scroll-snap-align:center}
      .medic-appearance-backdrop{position:fixed;inset:0;z-index:1000;background:rgba(9,20,34,.58);display:none;align-items:center;justify-content:center;padding:16px;overflow-y:auto}
      .medic-appearance-backdrop.visible{display:flex}.medic-appearance-panel{width:min(100%,560px);max-height:90dvh;overflow:auto;background:var(--white);color:var(--dark);border:1px solid var(--border);border-radius:22px;padding:20px;box-shadow:0 24px 70px rgba(0,0,0,.25)}
      .medic-appearance-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.medic-appearance-close{width:40px;height:40px;border:0;border-radius:12px;background:var(--soft);color:var(--dark);font-size:25px}
      .medic-theme-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}.medic-theme-choice{display:flex;align-items:center;gap:9px;padding:10px;border:1px solid var(--border);border-radius:13px;background:var(--white);color:var(--dark)}.medic-theme-choice.active{outline:2px solid var(--primary)}
      .medic-theme-swatch{width:28px;height:28px;flex:0 0 28px;border-radius:50%;background:linear-gradient(135deg,var(--swatch) 50%,var(--swatch-bg) 50%);border:1px solid var(--border)}
      .medic-color-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.medic-color-grid input{height:44px;padding:4px}.medic-upload-label{display:block;padding:13px;border:1px dashed var(--primary);border-radius:13px;background:var(--soft)}.medic-upload-label input{margin-top:8px;background:transparent;border:0;padding:4px}.medic-appearance-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:16px}
      @media(max-width:600px){#app{padding:13px 10px 30px}#page>.card,#page>.medic-disclosure,#page>section,#page>article{width:100%;max-width:calc(100vw - 20px);padding:15px;margin-inline:auto}.grid{grid-template-columns:minmax(0,1fr)}.medic-appearance-panel{padding:16px}}
      @media(min-width:760px){#page{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}#page>.quick-nav,#page>#professionalRecord,#page>#medicaccess-professional-phase-two{grid-column:1/-1}#page>.card,#page>.medic-disclosure{width:100%;max-width:820px}}
      .medic-disclosure>.medic-disclosure-title,.medic-form-disclosure>summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 18px;font-weight:750;color:#173b5b}
      .medic-disclosure>.medic-disclosure-title::-webkit-details-marker,.medic-form-disclosure>summary::-webkit-details-marker{display:none}
      .medic-disclosure>.medic-disclosure-title:after,.medic-form-disclosure>summary:after{content:"＋";font-size:20px;color:#1769aa}
      .medic-disclosure[open]>.medic-disclosure-title:after,.medic-form-disclosure[open]>summary:after{content:"−"}
      .medic-disclosure> .card{margin:0;border:0;border-top:1px solid #e4eaf1;border-radius:0;box-shadow:none}
      .medic-disclosure> .card:hover{transform:none}
      .medic-form-disclosure{border:1px solid #e4eaf1;border-radius:13px;margin:12px 0;overflow:hidden;background:#fbfdff}
      .medic-form-disclosure>summary{padding:13px 14px;font-size:14px}
      .medic-form-disclosure>form{padding:0 14px 14px}
      .quick-nav{display:flex;overflow-x:auto;overscroll-behavior-x:contain;white-space:nowrap;scroll-snap-type:x proximity}
      .quick-nav a{scroll-snap-align:start;flex:0 0 auto}
      @media(min-width:760px){#page{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px;align-items:start}#page>.quick-nav,#page>#professionalRecord,#page>#medicaccess-professional-phase-two{grid-column:1/-1}}
      @media(max-width:759px){.medic-disclosure>.medic-disclosure-title,.medic-form-disclosure>summary{padding:14px}}
    `;
    document.head.appendChild(style);
  }

  async function enhance() {
    installMedicAccessLayout();
    applyAppearance(readAppearance());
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
      installAppearanceButton();
      if (currentUser.role === "patient") { enhancePatient(); enhancePatientMedicalModules(); }
      else if (["doctor","nurse","lab"].includes(currentUser.role)) { enhanceProfessional(); enhanceProfessionalMedicalModules(); }
      else if (currentUser.role === "admin") enhanceAdmin();
    });
    observer.observe(app,{childList:true,subtree:true});
    if (currentUser) {
      installAppearanceButton();
      if (currentUser.role === "patient") { enhancePatient(); enhancePatientMedicalModules(); }
      else if (["doctor","nurse","lab"].includes(currentUser.role)) { enhanceProfessional(); enhanceProfessionalMedicalModules(); }
      else if (currentUser.role === "admin") enhanceAdmin();
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",enhance);
  else enhance();
})();