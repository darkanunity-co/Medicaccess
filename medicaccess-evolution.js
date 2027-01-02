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
    familyCard.insertAdjacentElement("afterend",card);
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
      if (currentUser.role === "patient") { enhancePatient(); enhancePatientMedicalModules(); }
      else if (["doctor","nurse","lab"].includes(currentUser.role)) { enhanceProfessional(); enhanceProfessionalMedicalModules(); }
      else if (currentUser.role === "admin") enhanceAdmin();
    });
    observer.observe(app,{childList:true,subtree:true});
    if (currentUser) {
      if (currentUser.role === "patient") { enhancePatient(); enhancePatientMedicalModules(); }
      else if (["doctor","nurse","lab"].includes(currentUser.role)) { enhanceProfessional(); enhanceProfessionalMedicalModules(); }
      else if (currentUser.role === "admin") enhanceAdmin();
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",enhance);
  else enhance();
})();