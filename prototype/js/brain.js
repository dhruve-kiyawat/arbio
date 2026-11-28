/* Arbio Front Desk prototype · the "free question" brain
 * Answers anything the guest types outside the scripted scenario, straight from the data pack
 * through the truth layer. It stands in for the Claude agent: same inputs (stay context, live
 * state), same output shape ({ text, nx, final, calls, apply }), so a real model can replace it later.
 *
 * Architecture & invariants:
 *   1. Multilingual (en, de, it, fr, es) with ASCII-umlaut normalization & localized data-pack output;
 *   2. Negation-aware Life-Safety & Emergency Triage ALWAYS runs first (CO, gas, fire/smoke,
 *      continuous siren, sparks, flooding/sewage, trapped person/lift, medical, shattered glass);
 *   3. Stay-window & payment/cancellation access guardrails NEVER leak codes, PINs, or Wi-Fi;
 *   4. Operational intent precedence prevents hijacks (broken/mould/flooding before equipment status,
 *      extensions/luggage before checkout, refunds before Wi-Fi/parking, cancellations before pets);
 *   5. Multi-intent composition answers compound guest messages cohesively;
 *   6. Every answer is sanitized (no internal staff notes, URLs, markdown bold, XSS, or literal null)
 *      and either resolves (final: true) or names a concrete next step with a time (nx).
 */
window.FDBrain = (function () {
  "use strict";

  /* ---- 1. Time, sanitization & safe helpers ---- */
  function plus(state, m) {
    return window.FDEngine.plusMinutes(state && state.clock ? state.clock.time : "10:00", m);
  }

  function stripHtml(s) {
    return String(s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  }

  // Knowledge entries are written for staff. Strip internal notes, staff URLs, and raw markdown.
  function sanitize(line) {
    return String(line || "")
      .replace(/\s*\((?=[^)]*\b(nicht|not|intern\w*|guests?|gäste\w*|don'?t|do not|staff|owner asked)\b)[^)]*\)/gi, "")
      .replace(/,?\s*siehe\s+\S+\.(at|de|com|org)\S*/gi, "")
      .replace(/\bapotheker\.or\.at\b/gi, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/[#*]/g, "")
      .replace(/^\s*-\s*/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cleanSnippet(text, max) {
    return stripHtml(text).slice(0, max || 60);
  }

  function isSunday(state) {
    var day = state && state.clock && state.clock.day;
    if (!day || day.length < 10) return false;
    var p = day.slice(0, 10).split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() === 0;
  }

  function isVienna(ctx) {
    return Boolean(ctx && ctx.city && (ctx.city.city === "Wien" || ctx.city.country === "AT"));
  }

  function emNumbers(ctx, lang) {
    if (isVienna(ctx)) {
      if (lang === "de") return "122 (Feuerwehr), 144 (Rettung) oder 112";
      if (lang === "it") return "122 (vigili del fuoco), 144 (ambulanza) o 112";
      if (lang === "fr") return "122 (pompiers), 144 (ambulance) ou 112";
      if (lang === "es") return "122 (bomberos), 144 (ambulancia) o 112";
      return "122 (fire), 144 (ambulance) or 112";
    }
    return "112";
  }

  function fireNumber(ctx) {
    return isVienna(ctx) ? "122" : "112";
  }

  function medNumber(ctx, lang) {
    if (isVienna(ctx)) {
      if (lang === "de") return "144 (Rettung) oder 112";
      return "144 (ambulance) or 112";
    }
    return "112";
  }

  /* ---- 2. Multilingual detection & ASCII German umlaut normalization ---- */
  function normDeAscii(t) {
    return String(t || "").toLowerCase()
      .replace(/\bmuell/g, "müll")
      .replace(/\bfoehn/g, "föhn")
      .replace(/haustuer/g, "haustür")
      .replace(/tuercode/g, "türcode")
      .replace(/tuerpin/g, "türpin")
      .replace(/\btuer(en)?\b/g, "tür$1")
      .replace(/schluessel/g, "schlüssel")
      .replace(/\bfrueh/g, "früh")
      .replace(/\bfuer\b/g, "für")
      .replace(/\bkoenn/g, "könn")
      .replace(/\bspaet/g, "spät")
      .replace(/\bmoecht/g, "möcht")
      .replace(/\bueber/g, "über")
      .replace(/\bgebuehr/g, "gebühr")
      .replace(/\bpruef/g, "prüf")
      .replace(/\boeffn/g, "öffn")
      .replace(/\baender/g, "änder")
      .replace(/\bverkuerz/g, "verkürz")
      .replace(/\bkuech/g, "küch")
      .replace(/\bhoeh/g, "höh")
      .replace(/\bzurueck/g, "zurück")
      .replace(/\bwaerm/g, "wärm")
      .replace(/\bdraussen\b/g, "draußen")
      .replace(/\bstrasse\b/g, "straße")
      .replace(/\blaeuft\b/g, "läuft")
      .replace(/\bnaecht/g, "nächt")
      .replace(/\bwaere\b/g, "wäre")
      .replace(/\bduerf/g, "dürf")
      .replace(/\bmuess/g, "müss")
      .replace(/\bstoer/g, "stör")
      .replace(/\bgepaeck/g, "gepäck")
      .replace(/\bnaechst/g, "nächst");
  }

  function detectLang(text, ctx) {
    var s = String(text || "");
    var low = s.toLowerCase();
    var tn = normDeAscii(low);

    var deScore = (tn.match(/\b(ich|wir|sie|ihr|ihre|ihren|ihrem|uns|unser|unsere|unseren|und|oder|aber|nicht|kein|keine|keinen|bitte|danke|hallo|guten|morgen|abend|hilfe|ist|sind|war|wäre|haben|kann|können|könnten|darf|dürfen|muss|müssen|soll|möchte|wo|wie|wann|was|warum|wer|der|die|das|den|dem|des|ein|eine|einen|einem|gibt|für|über|mit|von|aus|nach|bis|schon|noch|jetzt|heute|wohnung|zimmer|bad|küche|tür|türcode|schlüssel|schlüsselbox|heizung|wasser|strom|sicherung|sicherungskasten|müll|mülltonnen|föhn|reinigung|reinigungskraft|gepäck|stornieren|buchung|garagenplatz|tiefgarage|einfahrt|bude|denn|nen|halt|mal|eigentlich|auschecken|einchecken|bleiben|abstellen|außer|gerade|nochmal|später|früher|hund|katzen|haustier|rauchmelder|gastherme|aufzug|steckdose|funken|abwasser)\b/gi) || []).length
      + (s.match(/[äöüß]/gi) || []).length * 2
      + (low.match(/\b(muell\w*|foehn|tuercode|haustuer|schluessel\w*|frueh\w*|koennten|spaeter|fuer)\b/gi) || []).length * 2;

    var itScore = (low.match(/\b(buongiorno|buonasera|ciao|grazie|per favore|scusi|sarebbe|possibile|avere|lettino|campeggio|seggiolone|bambina|bambino|nostro|nostra|nostri|parcheggio|vicino|auto|noleggio|potete|darci|volo|ritardo|arriveremo|verso|notte|va bene|stesso|anche|dove|quando|appartamento|soggiorno|chiave|chiavi|codice|spazzatura|riscaldamento|caldaia|lavatrice|rimborso|stanza|già|più|può|del|della|per|con|una|uno|sono|siamo|avete)\b/gi) || []).length
      + (/c'è|l'una/i.test(low) ? 3 : 0);

    var frScore = (low.match(/\b(bonjour|bonsoir|salut|merci|nous|vous|votre|notre|avec|pour|dans|quel|quelle|quels|quelles|où|trouvent|poubelles|immeuble|appartement|séjour|machine|laver|fonctionne|aimerions|chaise|haute|enfant|mot de passe|pouvons|parler|personne|français|au sujet|remboursement|partiel|clé|clés|chauffage|problème|désolé|très|ça|une|des|les|est-ce|quand|comment)\b/gi) || []).length
      + (/[àâçéèêëîïôùûüœ]/i.test(s) && /\b(bonjour|merci|nous|vous|où|quel|poubelles|chaise|remboursement|français)\b/i.test(low) ? 3 : 0);

    var esScore = (low.match(/\b(hola|buenos|buenas|gracias|por favor|cuál|cual|dónde|donde|contraseña|basura|tira|lavadora|funciona|sigue|averiada|necesitamos|lavar|camisetas|después|despues|partido|queremos|reembolso|garaje|porque|pudimos|usarlo|primer|día|dia|apartamento|estancia|llave|llaves|código|calefacción|hablar|persona|español|está|están|también|para|con|las|los|del|una|uno|podemos|puede|nuestro|nuestra)\b/gi) || []).length
      + (/[¿¡ñ]/i.test(s) ? 3 : 0);

    var enScore = (low.match(/\b(the|is|are|was|were|you|your|we|our|my|i'm|can|could|would|should|will|have|has|had|not|don't|doesn't|isn't|won't|what|where|when|how|why|please|thanks|thank|hello|hi|sorry|apartment|flat|room|door|code|key|internet|router|password|heating|boiler|water|broken|working|stay|luggage|trash|bin|refund|hotel|colleague|person|help|outside|inside|just|now|today|tomorrow|tonight|building|floor|shower|kitchen|bathroom)\b/gi) || []).length;

    var scores = [
      ["de", deScore],
      ["it", itScore],
      ["fr", frScore],
      ["es", esScore],
      ["en", enScore]
    ];
    scores.sort(function (a, b) { return b[1] - a[1]; });
    if (scores[0][1] === 0) {
      var pref = ctx && ctx.lang ? ctx.lang.toLowerCase().slice(0, 2) : "en";
      return /^(en|de|it|fr|es)$/.test(pref) ? pref : "en";
    }
    return scores[0][0];
  }

  function L(map, lang) {
    if (map[lang] != null) return map[lang];
    return map.en != null ? map.en : map.de;
  }

  function L2(de, en, lang) {
    return lang === "de" ? de : en;
  }

  /* ---- 3. Data-pack localization helpers (never dump raw wrong-language snippets!) ---- */
  var LOC_PHRASES = {
    "fuse box in the hallway cupboard": { de: "im Flurschrank", en: "in the hallway cupboard", it: "nell'armadio del corridoio", fr: "dans le placard du couloir", es: "en el armario del pasillo" },
    "fuse box in the kitchen": { de: "in der Küche", en: "in the kitchen", it: "in cucina", fr: "dans la cuisine", es: "en la cocina" },
    "fuse box next to the entrance": { de: "neben dem Eingang", en: "next to the entrance", it: "accanto all'ingresso", fr: "à côté de l'entrée", es: "junto a la entrada" },
    "fuse box in the hallway above the door": { de: "im Flur über der Tür", en: "in the hallway above the door", it: "nel corridoio sopra la porta", fr: "dans le couloir au-dessus de la porte", es: "en el pasillo encima de la puerta" },
    "fuse box in the hallway": { de: "im Flur", en: "in the hallway", it: "nel corridoio", fr: "dans le couloir", es: "en el pasillo" },
    "fuse box next to the door": { de: "neben der Tür", en: "next to the door", it: "accanto alla porta", fr: "à côté de la porte", es: "junto a la puerta" },
    "main water valve under the kitchen sink": { de: "unter der Küchenspüle", en: "under the kitchen sink", it: "sotto il lavello della cucina", fr: "sous l'évier de la cuisine", es: "debajo del fregadero de la cocina" },
    "hallway cupboard, top shelf": { de: "im Flurschrank (oberes Fach)", en: "in the hallway cupboard, top shelf", it: "nell'armadio del corridoio, ripiano superiore", fr: "dans le placard du couloir, étagère du haut", es: "en el armario del pasillo, estante superior" },
    "hallway cupboard": { de: "im Flurschrank", en: "in the hallway cupboard", it: "nell'armadio del corridoio", fr: "dans le placard du couloir", es: "en el armario del pasillo" },
    "hallway, white box on the wall": { de: "im Flur (weißer Kasten an der Wand)", en: "in the hallway, white box on the wall", it: "nel corridoio, scatola bianca sul muro", fr: "dans le couloir, boîtier blanc au mur", es: "en el pasillo, caja blanca en la pared" },
    "living room, behind the tv": { de: "im Wohnzimmer hinter dem Fernseher", en: "in the living room, behind the TV", it: "in soggiorno, dietro la TV", fr: "dans le salon, derrière la télévision", es: "en el salón, detrás del televisor" },
    "living room, on the bookshelf": { de: "im Wohnzimmer im Bücherregal", en: "in the living room, on the bookshelf", it: "in soggiorno, sulla libreria", fr: "dans le salon, sur la bibliothèque", es: "en el salón, en la estantería" },
    "living room": { de: "im Wohnzimmer", en: "in the living room", it: "in soggiorno", fr: "dans le salon", es: "en el salón" },
    "on the shelf next to the tv": { de: "auf dem Regal neben dem Fernseher", en: "on the shelf next to the TV", it: "sullo scaffale accanto alla TV", fr: "sur l'étagère à côté de la télévision", es: "en la estantería junto al televisor" },
    "gallery, on the floor next to the stairs": { de: "auf der Galerie neben der Treppe", en: "in the gallery, on the floor next to the stairs", it: "in soppalco, vicino alle scale", fr: "dans la mezzanine, près de l'escalier", es: "en la galería, junto a las escaleras" },
    "under the tv": { de: "unter dem Fernseher", en: "under the TV", it: "sotto la TV", fr: "sous la télévision", es: "debajo del televisor" },
    "hallway": { de: "im Flur", en: "in the hallway", it: "nel corridoio", fr: "dans le couloir", es: "en el pasillo" },
    "storage room in the hallway": { de: "im Abstellraum im Flur", en: "in the storage room in the hallway", it: "nel ripostiglio del corridoio", fr: "dans le débarras du couloir", es: "en el trastero del pasillo" },
    "storage room": { de: "im Abstellraum", en: "in the storage room", it: "nel ripostiglio", fr: "dans le débarras", es: "en el trastero" },
    "storage under the bed": { de: "im Stauraum unter dem Bett", en: "in the storage under the bed", it: "nel vano sotto il letto", fr: "dans le rangement sous le lit", es: "en el espacio debajo de la cama" },
    "cupboard in the hallway": { de: "im Flurschrank", en: "in the cupboard in the hallway", it: "nell'armadio del corridoio", fr: "dans le placard du couloir", es: "en el armario del pasillo" },
    "bathroom cabinet": { de: "im Badezimmerschrank", en: "in the bathroom cabinet", it: "nell'armadietto del bagno", fr: "dans l'armoire de la salle de bain", es: "en el armario del baño" },
    "bathroom": { de: "im Badezimmer", en: "in the bathroom", it: "in bagno", fr: "dans la salle de bain", es: "en el baño" },
    "kitchen": { de: "in der Küche", en: "in the kitchen", it: "in cucina", fr: "dans la cuisine", es: "en la cocina" },
    "wardrobe": { de: "im Kleiderschrank", en: "in the wardrobe", it: "nell'armadio", fr: "dans l'armoire", es: "en el armario" },
    "wardrobe bedroom 2": { de: "im Kleiderschrank im 2. Schlafzimmer", en: "in the wardrobe in bedroom 2", it: "nell'armadio della seconda camera", fr: "dans l'armoire de la chambre 2", es: "en el armario del dormitorio 2" },
    "living room and bedroom 1": { de: "im Wohnzimmer und Schlafzimmer 1", en: "in the living room and bedroom 1", it: "in soggiorno e camera 1", fr: "dans le salon et la chambre 1", es: "en el salón y el dormitorio 1" }
  };

  function locPlace(raw, lang) {
    if (!raw) return "";
    var k = String(raw).trim().toLowerCase().replace(/\.$/, "");
    if (LOC_PHRASES[k]) return L(LOC_PHRASES[k], lang);
    if (lang === "en") return raw;
    // Word-level fallback localization for unseen unit locations
    var s = String(raw);
    if (lang === "de") {
      s = s.replace(/fuse box/gi, "Sicherungskasten")
        .replace(/hallway cupboard/gi, "Flurschrank")
        .replace(/hallway/gi, "Flur")
        .replace(/kitchen/gi, "Küche")
        .replace(/bathroom/gi, "Badezimmer")
        .replace(/living room/gi, "Wohnzimmer")
        .replace(/bedroom/gi, "Schlafzimmer")
        .replace(/storage room/gi, "Abstellraum")
        .replace(/wardrobe/gi, "Kleiderschrank")
        .replace(/under the sink/gi, "unter der Spüle")
        .replace(/next to the entrance/gi, "neben dem Eingang")
        .replace(/next to the door/gi, "neben der Tür")
        .replace(/above the door/gi, "über der Tür")
        .replace(/behind the tv/gi, "hinter dem Fernseher")
        .replace(/under the tv/gi, "unter dem Fernseher");
    }
    return s;
  }

  var EQUIP_LOC = {
    "high chair": { en: "high chair", de: "Hochstuhl", it: "seggiolone", fr: "chaise haute", es: "trona" },
    "hair dryer": { en: "hair dryer", de: "Föhn", it: "asciugacapelli", fr: "sèche-cheveux", es: "secador de pelo" },
    "cot": { en: "baby cot", de: "Babybett", it: "lettino da campeggio", fr: "lit bébé", es: "cuna" },
    "washing machine": { en: "washing machine", de: "Waschmaschine", it: "lavatrice", fr: "machine à laver", es: "lavadora" },
    "dishwasher": { en: "dishwasher", de: "Spülmaschine", it: "lavastoviglie", fr: "lave-vaisselle", es: "lavavajillas" },
    "dryer": { en: "dryer", de: "Trockner", it: "asciugatrice", fr: "sèche-linge", es: "secadora" },
    "nespresso": { en: "coffee machine", de: "Kaffeemaschine", it: "macchina del caffè", fr: "machine à café", es: "cafetera" },
    "heater": { en: "electric heater", de: "Heizlüfter", it: "stufetta elettrica", fr: "radiateur électrique", es: "calefactor eléctrico" },
    "iron": { en: "iron", de: "Bügeleisen", it: "ferro da stiro", fr: "fer à repasser", es: "plancha" },
    "monitor": { en: "monitor", de: "Bildschirm", it: "monitor", fr: "écran", es: "monitor" },
    "desk": { en: "desk", de: "Schreibtisch", it: "scrivania", fr: "bureau", es: "escritorio" },
    "air conditioning": { en: "air conditioning", de: "Klimaanlage", it: "aria condizionata", fr: "climatisation", es: "aire acondicionado" },
    "dehumidifier": { en: "dehumidifier", de: "Luftentfeuchter", it: "deumidificatore", fr: "déshumidificateur", es: "deshumidificador" },
    "speaker": { en: "Bluetooth speaker", de: "Bluetooth-Lautsprecher", it: "altoparlante Bluetooth", fr: "enceinte Bluetooth", es: "altavoz Bluetooth" },
    "towels": { en: "extra towels", de: "zusätzliche Handtücher", it: "asciugamani extra", fr: "serviettes supplémentaires", es: "toallas adicionales" },
    "dog bowl": { en: "dog bowl and blanket", de: "Hundenapf und Hundedecke", it: "ciotola e coperta per cane", fr: "gamelle et couverture pour chien", es: "cuenco y manta para perro" }
  };

  function locEquipName(key, rawName, lang) {
    if (EQUIP_LOC[key]) return L(EQUIP_LOC[key], lang);
    return rawName || key;
  }

  function locTrash(ctx, lang) {
    var gd = ctx.houseRules && ctx.houseRules.garbageDisposal;
    var loc = gd && gd.trashLocationInstructions && gd.trashLocationInstructions[0] ? gd.trashLocationInstructions[0].description : "";
    var sep = gd ? (gd.wasteSeparationInfo || "") : "";
    if (/basement/i.test(loc)) {
      return L({
        en: "The trash room is in the basement (-1), through the door next to the elevator. Please separate packaging, paper, organic, and general waste.",
        de: "Der Müllraum befindet sich im Keller (-1), durch die Tür neben dem Aufzug. Bitte trennen Sie Verpackung, Papier, Bio und Restmüll.",
        it: "Il locale spazzatura si trova nel seminterrato (-1), accanto all'ascensore. Per favore separate imballaggi, carta, organico e indifferenziata.",
        fr: "Le local poubelles se trouve au sous-sol (-1), à côté de l'ascenseur. Merci de trier emballages, papier, biodéchets et ordures ménagères.",
        es: "El cuarto de basura está en el sótano (-1), por la puerta junto al ascensor. Por favor, separe envases, papel, orgánico y resto."
      }, lang);
    }
    if (/bike stands/i.test(loc)) {
      return L({
        en: "The trash bins are in the courtyard on the right side, behind the bike stands. Yellow: packaging, blue: paper, brown: food waste, black: general waste; glass containers are at the corner of Kollwitzstraße.",
        de: "Die Mülltonnen stehen im Hof rechts hinter den Fahrradständern. Gelb: Verpackungen, Blau: Papier, Braun: Bio, Schwarz: Restmüll; Glascontainer an der Ecke Kollwitzstraße.",
        it: "I bidoni della spazzatura sono nel cortile sul lato destro, dietro le rastrelliere delle bici. Si prega di fare la raccolta differenziata.",
        fr: "Les poubelles se trouvent dans la cour à droite, derrière les supports à vélos. Merci de respecter le tri sélectif dans votre immeuble.",
        es: "Los contenedores de basura están en el patio a la derecha, detrás de los soportes de bicicletas. Por favor, separe los residuos."
      }, lang);
    }
    if (/ground floor hall/i.test(loc)) {
      return L({
        en: "The trash bins are in the courtyard, through the door at the end of the ground-floor hall. Please separate general waste, paper, plastic (Gelber Sack), and glass at the corner.",
        de: "Die Mülltonnen stehen im Innenhof, durch die Tür am Ende des Erdgeschoss-Flurs. Bitte trennen Sie Restmüll, Papier, Plastik (Gelber Sack) und Glas an der Ecke.",
        it: "I bidoni della spazzatura si trovano nel cortile, oltre la porta in fondo all'ingresso al piano terra.",
        fr: "Les poubelles se trouvent dans la cour, par la porte au bout du hall au rez-de-chaussée.",
        es: "Los contenedores de basura están en el patio, por la puerta al final del vestíbulo de la planta baja."
      }, lang);
    }
    if (lang === "en" && (loc || sep)) return sanitize((loc + " " + sep).trim());
    return L({
      en: "The trash bins are in the courtyard.",
      de: "Die Mülltonnen stehen im Innenhof.",
      it: "I bidoni della spazzatura si trovano nel cortile.",
      fr: "Les poubelles se trouvent dans la cour de l'immeuble.",
      es: "Los contenedores de basura están en el patio del edificio."
    }, lang);
  }

  function locParking(ctx, lang) {
    var p = ctx.parking;
    if (!p) return null;
    var instr = p.instructions || "";
    if (/parkzone 50/i.test(instr)) {
      return L({
        en: "There is no parking on site. Street parking is available in the paid zone (Parkzone 50), Monday to Saturday from 9:00 to 20:00.",
        de: "Es gibt keinen Parkplatz direkt am Haus. Parken auf der Straße ist in der kostenpflichtigen Parkzone 50 möglich (Mo–Sa 9:00–20:00 Uhr).",
        it: "Non c'è parcheggio nella struttura. È possibile parcheggiare in strada nella zona a pagamento (Parkzone 50), dal lunedì al sabato dalle 9:00 alle 20:00.",
        fr: "Il n'y a pas de parking sur place. Le stationnement dans la rue est en zone payante (Parkzone 50), du lundi au samedi de 9h à 20h.",
        es: "No hay aparcamiento en el edificio. Hay aparcamiento de pago en la calle (Parkzone 50) de lunes a sábado de 9:00 a 20:00."
      }, lang);
    }
    if (/kanalgasse/i.test(instr)) {
      return L({
        en: "There is an underground garage with entry from the side street (Kanalgasse), height limit 2.00 m, available only for apartments with a booked and paid space (€15 per night).",
        de: "Es gibt eine Tiefgarage mit Einfahrt über die Seitenstraße (Kanalgasse), Einfahrtshöhe 2,00 m. Sie ist nur mit vorher gebuchtem und bezahltem Stellplatz nutzbar (15 € pro Nacht).",
        it: "C'è un garage sotterraneo con ingresso da Kanalgasse (altezza massima 2,00 m), riservato solo agli appartamenti con posto prenotato e pagato (15 € a notte).",
        fr: "Il y a un garage souterrain accessible par la rue Kanalgasse (hauteur max 2,00 m), réservé aux séjours ayant réservé et payé une place (15 € par nuit).",
        es: "Hay un garaje subterráneo con entrada por Kanalgasse (altura máxima 2,00 m), solo para estancias con plaza reservada y pagada (15 € por noche)."
      }, lang);
    }
    return sanitize(instr);
  }

  function locLuggage(ctx, lang) {
    if (isVienna(ctx)) {
      return L({
        en: "There is no luggage storage in the building. Nearby options in Vienna: Hauptbahnhof lockers (€3.50 small / €5 large per 24h) and staffed luggage service (06:00–22:00), Westbahnhof station lockers, or Bounce and Radical Storage shops near Naschmarkt (around €6–8 per bag).",
        de: "Im Gebäude gibt es leider keine Gepäckaufbewahrung. In der Nähe in Wien: Schließfächer am Hauptbahnhof (klein 3,50 €, groß 5 € pro 24 Std.) und besetzte Gepäckaufbewahrung (6:00–22:00 Uhr), Schließfächer am Westbahnhof sowie Bounce oder Radical Storage nahe Naschmarkt (ca. 6–8 € pro Gepäckstück).",
        it: "Non c'è un deposito bagagli nell'edificio. Opzioni vicine a Vienna: armadietti a Hauptbahnhof (3,50–5 € / 24h) e servizio custodito (6:00–22:00), armadietti a Westbahnhof, oppure Bounce e Radical Storage vicino al Naschmarkt (circa 6–8 € a bagaglio).",
        fr: "Il n'y a pas de consigne à bagages dans l'immeuble. Options proches à Vienne : casiers à Hauptbahnhof (3,50–5 € / 24h) et consigne (6h–22h), casiers à Westbahnhof, ou Bounce et Radical Storage près du Naschmarkt (environ 6–8 € par bagage).",
        es: "No hay consigna de equipaje en el edificio. Opciones cercanas en Viena: taquillas en Hauptbahnhof (3,50–5 € / 24h) y servicio atendido (6:00–22:00), taquillas en Westbahnhof, o Bounce y Radical Storage cerca de Naschmarkt (unos 6–8 € por maleta)."
      }, lang);
    }
    var kn = ctx.knowledge.find(function (x) { return /luggage|house manual/i.test(x.latestRevision.title); });
    if (kn && /bags & more/i.test(kn.latestRevision.bodyMarkdown)) {
      return L({
        en: "There is no luggage storage in the building. The nearest options are luggage lockers at Hauptbahnhof or the shop \"Bags & More\" on Kastanienallee (€6 per bag per day, open 9:00 to 20:00).",
        de: "Im Gebäude gibt es leider keine Gepäckaufbewahrung. Die nächsten Möglichkeiten sind Schließfächer am Hauptbahnhof oder der Laden \"Bags & More\" in der Kastanienallee (6 € pro Gepäckstück/Tag, 9:00–20:00 Uhr).",
        it: "Non c'è un deposito bagagli nell'edificio. Le opzioni più vicine sono gli armadietti a Hauptbahnhof o il negozio \"Bags & More\" su Kastanienallee (6 € al giorno, aperto 9:00–20:00).",
        fr: "Il n'y a pas de consigne à bagages dans l'immeuble. Les options les plus proches sont les casiers à Hauptbahnhof ou la boutique \"Bags & More\" sur Kastanienallee (6 € par bagage/jour, 9h–20h).",
        es: "No hay consigna de equipaje en el edificio. Las opciones más cercanas son las taquillas en Hauptbahnhof o la tienda \"Bags & More\" en Kastanienallee (6 € por maleta/día, de 9:00 a 20:00)."
      }, lang);
    }
    return L({
      en: "There is no luggage storage in the building. The nearest options are luggage lockers at Berlin Hauptbahnhof or nearby Bounce / Radical Storage drop-off points.",
      de: "Im Gebäude gibt es leider keine Gepäckaufbewahrung. Die nächsten Möglichkeiten sind Schließfächer am Berliner Hauptbahnhof oder nahegelegene Bounce-/Radical-Storage-Standorte.",
      it: "Non c'è un deposito bagagli nell'edificio. Le opzioni più vicine sono gli armadietti a Berlin Hauptbahnhof o i punti Bounce / Radical Storage vicini.",
      fr: "Il n'y a pas de consigne à bagages dans l'immeuble. Les options les plus proches sont les casiers de Berlin Hauptbahnhof ou les points Bounce / Radical Storage.",
      es: "No hay consigna de equipaje en el edificio. Las opciones más cercanas son las taquillas de Berlin Hauptbahnhof o puntos Bounce / Radical Storage."
    }, lang);
  }

  function locSundayShops(ctx, lang) {
    if (isVienna(ctx)) {
      return L({
        en: "Supermarkets are closed on Sundays in Vienna. Open anyway: Billa and Spar inside Westbahnhof, Hauptbahnhof, and Praterstern stations. On December 8 (public holiday), many shops open from 10:00 to 18:00 while most regular supermarkets stay closed.",
        de: "Am Sonntag haben Supermärkte in Wien geschlossen. Geöffnet haben Billa und Spar im Westbahnhof, Hauptbahnhof und am Praterstern. Am 8. Dezember haben viele Geschäfte von 10 bis 18 Uhr geöffnet, Supermärkte jedoch meist geschlossen.",
        it: "I supermercati a Vienna sono chiusi la domenica. Sono aperti Billa e Spar nelle stazioni Westbahnhof, Hauptbahnhof e Praterstern.",
        fr: "Les supermarchés sont fermés le dimanche à Vienne. Sont ouverts : Billa et Spar dans les gares de Westbahnhof, Hauptbahnhof et Praterstern.",
        es: "Los supermercados están cerrados los domingos en Viena. Abren Billa y Spar en las estaciones de Westbahnhof, Hauptbahnhof y Praterstern."
      }, lang);
    }
    return L({
      en: "Regular shops and supermarkets are closed on Sundays and public holidays in Berlin. Open anyway: supermarkets at Hauptbahnhof, Ostbahnhof, and Friedrichstraße station, plus local Spätis (corner shops), most open until late.",
      de: "In Berlin haben Geschäfte und Supermärkte an Sonn- und Feiertagen geschlossen. Geöffnet sind Supermärkte am Hauptbahnhof, Ostbahnhof und Bahnhof Friedrichstraße sowie die meisten Spätis bis spät abends.",
      it: "I negozi e supermercati a Berlino sono chiusi la domenica. Sono aperti i supermercati a Hauptbahnhof, Ostbahnhof e Friedrichstraße, oltre agli Späti locali.",
      fr: "Les magasins et supermarchés sont fermés le dimanche à Berlin. Sont ouverts les supermarchés à Hauptbahnhof, Ostbahnhof et Friedrichstraße, ainsi que les Spätis.",
      es: "Las tiendas y supermercados están cerrados los domingos en Berlín. Abren los supermercados en Hauptbahnhof, Ostbahnhof y Friedrichstraße, además de los Spätis locales."
    }, lang);
  }

  function locPharmacy(ctx, lang, byTime) {
    return L({
      en: "On Sundays and at night, emergency pharmacies (Notdienstapotheke) operate on a daily rotating duty schedule. I'm looking up the nearest open pharmacy on duty right now and will send you the address by " + byTime + ".",
      de: "An Sonn- und Feiertagen sowie nachts haben Notdienstapotheken (täglich wechselnder Notdienst) geöffnet. Ich schicke Ihnen bis " + byTime + " Uhr die nächste geöffnete Notdienstapotheke mit Adresse.",
      it: "La domenica e di notte sono aperte le farmacie di turno (Notdienstapotheke). Cerco subito la farmacia aperta più vicina e le invio l'indirizzo entro le " + byTime + ".",
      fr: "Le dimanche et la nuit, les pharmacies de garde (Notdienstapotheke) assurent le service. Je recherche la pharmacie ouverte la plus proche et je vous envoie l'adresse d'ici " + byTime + ".",
      es: "Los domingos y por la noche funcionan las farmacias de guardia (Notdienstapotheke). Busco la farmacia abierta más cercana y le envío la dirección antes de las " + byTime + "."
    }, lang);
  }

  /* ---- 4. Negation-aware hazard matcher ---- */
  function hasUnnegated(text, termRx) {
    var flags = termRx.flags.indexOf("g") >= 0 ? termRx.flags : termRx.flags + "g";
    var re = new RegExp(termRx.source, flags);
    var m;
    while ((m = re.exec(text)) !== null) {
      var idx = m.index;
      var start = Math.max(0, idx - 42);
      var before = text.slice(start, idx);
      // Cut at the last sentence/clause separator so negation doesn't bleed across clauses
      var sep = before.search(/[.!?;\n—–-][^.!?;—–\n-]*$/);
      if (sep >= 0) before = before.slice(sep + 1);
      // Do not let a previous clause's negation ("funktioniert ... nicht mehr und stinkt verbrannt")
      // bleed across "und"/"and"/"aber"/"but" unless it is a short coordinated negation ("no sparks or burning").
      var conj = before.match(/^(.*\b(?:und|and|aber|but)\b\s+)(.*)$/i);
      if (conj) {
        var shortCoordNeg = /\b(no|neither|kein\w*|weder)\s+\S+(?:\s+\S+)?\s+(?:or|nor|oder|noch|und|and)\s*$/i.test(before);
        if (!shortCoordNeg) before = conj[2];
      }
      var negated = /\b(no|not|don'?t|doesn'?t|didn'?t|never|without|none|neither|nor|zero|haven'?t|hasn'?t|kein|keine|keinen|keinem|keiner|nicht|nichts|weder|noch|ohne|nie|niemals|pas de|aucune?|sans|nessuna?|non|senza|sin|ning[uú]na?)\b[^.!?;,\n]*$/i.test(before);
      if (!negated) return true;
    }
    return false;
  }

  /* ---- 5. Access window, credentials & unit-capability helpers ---- */
  function accessBlockReason(ctx, win) {
    var r = ctx.r || {};
    var ls = (r.lifecycleState || "").toLowerCase();
    var ps = (r.paymentState || "").toLowerCase();
    var phase = win ? win.phase : "during";
    var reason = win && win.reason ? String(win.reason).toLowerCase() : "";

    if (phase === "cancelled" || phase === "no_show" || phase === "expired" ||
        /^(cancelled|no_show|expired)$/.test(reason) ||
        (window.FDData && window.FDData.isBlockedLifecycle ? window.FDData.isBlockedLifecycle(r) : /^(cancelled|no_show|expired)$/.test(ls))) {
      return "cancelled";
    }
    if (phase === "payment_required" || phase === "unpaid" ||
        /unpaid|payment|awaiting_charge|charge_failed|payment_invalid/.test(reason) ||
        (window.FDData && window.FDData.isUnpaidBlocked ? window.FDData.isUnpaidBlocked(r) : ((ls === "confirmed" || ls === "booked") && /^(awaiting_charge|payment_invalid|charge_failed|unpaid)$/.test(ps) && !(r.totalPaid > 0)))) {
      return "unpaid";
    }
    if (phase === "before") return "before";
    if (phase === "after") return "after";
    if (phase !== "during" || (win && win.blocked)) return "blocked";
    return null;
  }

  function hasKeyLocker(ctx) {
    if (ctx.accessType === "key_locker" || ctx.keyPointSundayClosed) return true;
    var stepHit = (ctx.steps || []).some(function (s) {
      return (s.accessMethods || []).some(function (m) { return m.type === "key_locker"; }) ||
        (s.lock && /keypoint|locker/i.test((s.lock.storageBrand || "") + " " + (s.lock.storageType || "")));
    });
    if (stepHit) return true;
    return (ctx.knowledge || []).some(function (k) {
      return /keypoint|trafik/i.test((k.latestRevision && k.latestRevision.bodyMarkdown) || "");
    });
  }

  function extractPickupCode(ctx) {
    if (ctx.keyPointCode) return String(ctx.keyPointCode);
    if (ctx.pickupCode) return String(ctx.pickupCode);
    if (ctx.facts && ctx.facts.access && ctx.facts.access.keyPointCode) return String(ctx.facts.access.keyPointCode);
    var conv = ctx.conversation;
    if (conv && Array.isArray(conv.messages)) {
      for (var i = 0; i < conv.messages.length; i++) {
        var b = conv.messages[i].body || "";
        var m = b.match(/pickup code[:\s]+(\d{4,8})/i) || b.match(/keypoint[^.\n]*code[:\s]+(\d{4,8})/i);
        if (m) return m[1];
      }
    }
    return null;
  }

  function hasPrimaryKeyBox(ctx) {
    if (typeof ctx.hasPrimaryKeyBox === "boolean") return ctx.hasPrimaryKeyBox;
    if (ctx.personalCode || (ctx.codes && ctx.codes.length)) return false;
    if (ctx.keyBoxCode) return true;
    return (ctx.steps || []).some(function (s) {
      return s.lock && s.lock.classification === "primary" && s.lock.storageType === "keybox";
    });
  }

  function hasBackupKeyBox(ctx) {
    return (ctx.steps || []).some(function (s) {
      return s.lock && s.lock.classification === "backup" && s.lock.storageType === "keybox";
    }) || Boolean(ctx.facts && ctx.facts.backupCode && ctx.facts.backupCode.values && ctx.facts.backupCode.values.length);
  }

  function buildingCodeNow(ctx, state) {
    var day = state && state.clock ? state.clock.day : null;
    if (window.FDData && typeof window.FDData.buildingCodeForDate === "function") {
      var code = window.FDData.buildingCodeForDate(ctx, day);
      if (code) return code;
    }
    var bc = ctx.buildingCode || null;
    if (ctx.property && ctx.property.resourceId === "prp-2907a8a99479") {
      if (day && day >= "2026-12-01") return "8124#";
      if (bc) return bc;
      return "4471#";
    }
    return bc;
  }

  /* ---- 6. Shared Regexes & Multilingual Equipment Catalog ---- */
  var RX = {
    // Safety / emergency patterns
    coAlarm: /\b(co[- ]?(alarm|detector|melder|sensor)|carbon monoxide|kohlenmonoxid\w*)\b/i,
    detector: /\b(smoke ?(detector|alarm)s?|rauchmelder|feuermelder)\b|\b(piept|piepen|piepst|beeps?|beeping|chirp(s|ing)?)\b/i,
    continuousAlarm: /(smoke ?(alarm|detector)|rauchmelder|feuermelder|alarm).{0,65}(continuous|nonstop|non-stop|shrieking|loud|siren|blaring|dauerton|heult|durchgehend|alarms on other floors)|(continuous|nonstop|shrieking|blaring|dauerton).{0,45}(alarm|siren|rauchmelder)/i,
    realFireTerms: /\b(fire|feuer|brennt|flames?|flammen|thick smoke|dense smoke|smoke pouring|smoke filling|smoke in the|smoke from|rauch in der|rauch aus|dichter rauch|brandgeruch|es raucht)\b|smell(s|ing)? (strongly )?(of |like )?(smoke|burning)|riech(e|en|st|t).{0,25}(rauch|brand|verbrannt|verschmort)/gi,
    sparksTerms: /\b(sparks?|sparking|funken|sprühen funken|verschmort|burning plastic|stinkt verbrannt|verbranntem plastik|electrical fire|short circuit|kurzschluss)\b/gi,
    gasHazardTerms: /\b(gas ?leak|gasgeruch|gas smell|rotten eggs?|faule[rn]? eier[n]?)\b|smell(s|ing)? (of )?gas|riech(e|en|st|t).{0,25}(gas|faulen eiern)|gas.{0,15}(tritt aus|leckt)|gastherme.{0,35}zischt|zischt.{0,35}gastherme|hissing.{0,30}(gas|boiler|pipe)/gi,
    gasLightQuestion: /(gastherme.{0,40}licht anmachen|licht anmachen.{0,40}gastherme|gas.{0,25}light switch|turn on.*light.*gas)/i,
    postEvacSafe: /\b(safely outside|outside in fresh air|draußen im hof|draußen vor|in sicherheit|evacuated|am outside|are outside|sind.*draußen)\b/i,
    postEvacCalled: /\b(called 112|called 122|called 144|112 gerufen|122 gerufen|144 gerufen|fire brigade|feuerwehr|ambulance|rettung|on their way|is arriving)\b/i,
    medicalUrgent: /\b(collapsed|passed out|fainted|blacked out|not breathing|stopped breathing|barely breathing|isn'?t breathing|no pulse|isn'?t responding|not waking up|isn'?t waking up|won'?t wake up|unresponsive|unconscious|bewusstlos|ohnmächtig|zusammengebrochen|umgekippt|atmet nicht\w*|keine atmung|regt sich nicht|wacht nicht auf|notarzt|ambulance|krankenwagen|rettungswagen|heart attack|herzinfarkt|stroke|schlaganfall|seizure|choking|erstick\w*|asthma attack|wheezing badly|breathing is getting tight|atemnot|cannot breathe|can'?t breathe|severe bleeding|blutet stark)\b/i,
    nonMedicalEmergency: /\b(emergency\s+(key ?box|key|keys|code|codes|contact|number|pharmacy|line|exit|repair|plumber|backup|locksmith)|notfall(schlüssel|box|code|kontakt|nummer|apotheke|leitung))\b/i,
    epipenMed: /\b(epipen|epi-pen|inhalator|inhaler|insulin|lebenswichtig\w*|medikament\w*)\b/i,
    firstAid: /\b(first[- ]?aid|erste[- ]?hilfe|verbandskasten|verbandkasten)\b/i,
    trappedInside: /(trapped (in|inside)|eingesperrt|kommt nicht (mehr )?(aus dem|raus)|nicht mehr raus|can'?t get out|cannot get out|stuck inside|klinke.{0,30}(abgebrochen|kaputt)|tür von außen nicht auf|\b(i|we|she|he|child|kid|daughter|son|friend|guest|someone|person|kind|tochter|sohn)\b.{0,20}\blocked in(side)?)/i,
    elevatorWord: /\b(aufzug|lift|elevator)\b/i,
    elevatorStuckCue: /(fest\b|stecke|steckt|stuck|trapped|reagiert nicht|notrufknopf|zwischen den stockwerken|steht.{0,30}fest)/i,
    waterShutoff: /\b(shut[- ]?off|water valve|main valve|wasserhahn abdrehen|hauptwasserhahn|absperrventil|wasser abstellen)\b/i,
    waterFlood: /(water|wasser).{0,35}(pouring|flooding|pooling|gushing|ceiling|decke|läuft aus|strömt)|flood(ing|ed)?|burst pipe|rohrbruch|ceiling leak|decke tropft|water.{0,30}socket|wasser.{0,30}steckdose/i,
    sewageBackup: /(abwasser|sewage|fäkalien|toilette.{0,20}(läuft über|überlauf\w*)|toilet.{0,20}overflow\w*|duschabfluss.{0,25}(hoch|läuft|stinkt)|drain.{0,25}back(ed|ing)? up)/i,
    noWater: /(kein wasser|no water|wasser abgestellt|water shut ?off|water cut|aus den wasserhähnen.{0,20}kein|taps.{0,20}dry)/i,
    shatteredGlass: /(shatter(ed)?|smashed|zerbrochen|zersplittert|eingeschlagen).{0,40}(glass|glas|window|fenster|terrace door|balkontür|terrassentür|door|tür)|broken glass is everywhere|glass.{0,25}everywhere|scherben überall/i,
    smashedColdFollowup: /(nobody is (cut|hurt|injured)|no one is (cut|hurt|injured)|niemand.{0,15}verletzt).{0,80}(freezing|cold|degrees|sleep|terrace door|window|smashed|shattered)/i,
    breakerRetrip: /(sicherung.{0,45}(wieder hoch|wieder einschalt|hochdrücken|rausgeflogen|raus und es funkt)|flipped.{0,35}(switch|breaker).{0,35}tripped|tripped back down|breaker.{0,25}trips? again|darf ich die sicherung)/i,

    // Access & credentials
    accessRequest: /(?:^|[\s(¿¡"'-])(wi-?fi|wlan|passwor[dt]|passcode|codes?|pin|türcode|türpin|haustürcode|zugangscode|zugangsdaten|abholcode|pickup code|key ?box|schlüsselbox|ersatzschlüssel\w*|backup key\w*|spare key\w*|notfallschlüssel\w*|keypoint|trafik|mot de passe|contrase[ñn]a|codice|cl[ée]s?|chiav[ei]|llaves?|schlüssel)(?=$|[\s.,!?;:)"'-])/i,
    backupKeyExplicit: /\b(backup|ersatz\w*|spare|emergency)\s*(key|keys|schlüssel|code|box|key ?box)\b|\b(ersatzschlüssel|notfallschlüssel)\w*\b/i,
    keyBoxWord: /\b(key ?box|schlüsselbox)\b/i,
    codeWord: /\b(codes?|pin|türcode|haustürcode|türpin|zugangscode|door code|pickup code|abholcode|codice)\b/i,
    lockoutStuck: /(wohnungstür|haustür|apartment door|front door|the door|tür).{0,30}(won'?t open|doesn'?t open|does not open|geht nicht auf|öffnet nicht|does not work|funktioniert nicht)|(keypad|tastenfeld|smart ?lock).{0,30}(blink|rot|red|tot|dead|not working|funktioniert nicht)|\b(locked out|ausgesperrt)\b/i,

    // Operational intents
    doubleBooking: /(other people'?s (things|stuff|luggage|bags|suitcases|clothes|belongings)|someone else'?s (luggage|bags|suitcases|belongings|stuff|things|clothes)|stranger'?s (luggage|bags|stuff|things|belongings)|someone is (already )?(living|staying|inside) here|already occupied|already in (our|the) (flat|apartment)|double[- ]?book|doppelbuchung|jemand (wohnt|ist schon) in der wohnung|fremde[sr]? (sachen|gepäck|koffer|kleidung))/i,
    mould: /\b(mould|mold|schimmel\w*)\b/i,
    bedBugs: /\b(bed ?bugs?|bettwanzen|wanzen|pests?|ungeziefer|infested|befall(en)?)\b|itchy.{0,20}bites|brown bugs|bugs.{0,30}(biting|bites|mattress|bed|sheets)|biting.{0,25}(bed|mattress|night|us|me)|insects?.{0,25}(mattress|bed)|insekten.{0,25}(bett|matratze)|next guest sleep in that|stiche.{0,25}(bett|matratze)/i,
    boilerF22: /\b(f\.?22|f\.?75)\b|wasser.{0,25}(therme|heizung|boiler).{0,25}nachfüll|(nachfüll|refill).{0,25}(bar|pressure|wasserdruck|therme|boiler)|zeiger.{0,25}bar/i,
    boilerF28: /\b(f\.?28|f\.?29)\b/i,
    boilerDisplayOff: /(display|anzeige).{0,35}(therme|gastherme|boiler).{0,25}(aus|off|tot|blank)|(therme|gastherme|boiler).{0,35}(display.{0,20}(aus|off|tot|blank)|leuchtet kein licht|kein licht mehr)/i,
    heatingRelocate: /(freezing|frieren|cannot stay|can'?t stay|nicht bleiben).{0,55}(hotel|move|relocat|another apartment|refund|toddler|son|baby|loft)|(electric heater|heizlüfter).{0,45}(only warms|not enough|nicht ausreichend|reicht nicht|hotel)|(book us a hotel|move us to another|technician.{0,35}no fix until monday)/i,
    boilerRoomUnlock: /(basement boiler room|heizungsraum|heizungskeller|unlock.{0,25}boiler|turn.{0,25}central heating back on)/i,
    heatingProblem: /(central heating|zentralheizung|radiators?|heizkörper|heizung|nachtspeicher\w*|gastherme|therme|boiler).{0,45}(cold|kalt|eiskalt|won'?t work|not working|outage|ausgefallen|kaputt|tot|no heating|keine heizung|until monday|erst.*montag)|(no heating|keine heizung|no hot water|kein warmwasser|kein warmes wasser)|(ice cold|eiskalt).{0,35}(shower|dusche|wasser|radiator|heizung)|(shower|dusche).{0,30}(ice cold|eiskalt|no hot water|kalt geworden)|notice in the staircase|aushang im treppenhaus/i,
    powerOutage: /\b(power (just )?(went out|is out|outage|cut)|no (power|electricity)|stromausfall|kein strom|pitch black|fuse ?box|sicherungskasten|circuit breaker|sicherung(en)?)\b/i,
    wifi: /\b(wi-?fi|wlan|internet|router|fritz!?box|vodafone|network|netzwerk)\b/i,
    netProblem: /\b(down|slow|langsam|offline|drops?|dropping|broken|kaputt|defekt|outage|störung|disconnect\w*|zero signal|no signal|kein signal|won'?t connect|can'?t connect|cannot connect|nicht verbinden|blinking red|blinkt rot|red lights?|rote[sn]? licht|how do i fix|still offline|still nothing)\b|light is off|licht.{0,15}aus|not (working|work)|doesn'?t work|isn'?t working|no internet|kein internet|geht nicht|funktioniert nicht/i,
    refund: /\b(refund|erstattung|money back|geld zurück|compensation|entschädigung|gutschrift|reimburs\w*|remboursement|reembolso|rimborso)\b|something back for/i,
    hotelReimburse: /(booked a hotel|hotel.{0,35}reimburs|reimburs.{0,35}hotel|pay for.{0,20}hotel|hotel.{0,25}refund)/i,
    laundryReimburse: /(laundromat|waschsalon|laundry|kits).{0,45}(cost|cover|reimburs|receipt|quittung|beleg|refund)|(reimburs|erstatt).{0,35}(laundromat|waschsalon|receipt|quittung|beleg)/i,
    reviewChase: /(review window|posting my|writing my review|\d-star review|bewertung.{0,20}schreib|no answer yet|keine antwort|nobody ever wrote back|promised.{0,25}compensation|open a case with airbnb)/i,
    invoiceBilling: /\b(invoice|rechnung|vat|mwst|ust|billing|nightly rate|price per night|preis pro nacht|same.{0,15}rate)\b|\breceipt\b/i,
    cityTaxDeposit: /\b(ortstaxe|city tax|übernachtungsteuer|kurtaxe|security deposit|kaution|deposit held)\b/i,
    cancelBooking: /\b(stornier\w*|cancel(lation)?|annul\w*|cancellare|cancelar)\b/i,
    modifyBooking: /(buchung|reservierung|booking|reservation|stay|aufenthalt).{0,35}(ändern|verkürz\w*|umbuch\w*|verschieb\w*|modif\w*|shorten|change dates?)|(ändern|verkürz\w*|umbuch\w*|shorten|modify).{0,35}(buchung|reservierung|booking|reservation|dates?|tage)/i,
    stayExtension: /(extend(ed)?|verlänger\w*|one more week|another week|extra nights?|more nights?|weitere nächte|noch eine woche|stay longer.{0,25}(week|night|day|until (mon|tue|wed|thu|fri|sat|sun|\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))))|(booked from.{0,25}move to another|move to another apartment.{0,45}(desk|wi-?fi|internet|calls))/i,
    luggage: /\b(luggage|bags?|suitcases?|gepäck|koffer|valise|bagages?|valigi[ae]|equipaje|maletas?)\b/i,
    cleanerClash: /(reinigungskraft|cleaner|putzfrau|housekeeping).{0,40}(vor der tür|at the door|standing outside|gekommen|kam gerade)|(noch in der wohnung|still inside|in ruhe packen).{0,40}(reinigung|cleaner|putz)|(wann kommt die reinigung jetzt wieder)/i,
    dirtyUrgent: /(dirty|filthy|stains?|schmutzig|dreckig|flecken?|not clean(ed)?|nicht sauber|unmade|not made|nicht gemacht|full trash bag|voller müll|only \d+ towels|zu wenig handtücher|nowhere to sleep|when.{0,20}cleaner coming back|wann kommt die reinigung zurück)/i,
    cleaning: /\b(cleaning|cleaner|housekeeping|reinigung|putz\w*|sauber machen)\b/i,
    noisePolice: /\b(police|polizei|noise complaint|ruhestörung|lärmbeschwerde|because of noise|wegen lärm|loud music|laute musik)\b|neighbour.{0,25}(rude|complain|beschwer)/i,
    terraceVisitors: /(friends over|visitors|besuch|gäste einladen|party|feiern).{0,40}(tonight|heute|terrace|terrasse|flat|apartment|wohnung|music)|(roof terrace|dachterrasse).{0,40}(tonight|friends|music|open|use|benutzen)/i,
    damageReport: /(report.{0,20}damage|schaden melden|accidentally broke|aus versehen.{0,20}(kaputt|zerbrochen)|broke (two|a|some|\d+)?\s*(wine )?glass|chipped a|rotweinfleck|kaputt gemacht)/i,
    smoking: /\b(smoking|can i smoke|smoke on|rauchen|zigarette\w*|cigarettes?|kippen)\b/i,
    earlyCheckin: /(früher (einchecken|kommen|rein|in die wohnung)|early check[- ]?in|check[- ]?in earlier|come earlier|before 15|vor 15|früher.{0,15}als \d{1,2})/i,
    checkout: /check[- ]?out|auschecken|abreise\w*|leave later|stay (until|longer)|länger.{0,20}bleiben|bis \d{1,2}(:\d{2})?\s*uhr.{0,25}bleiben|später (gehen|auschecken|abreisen|raus)|late check/i,
    checkin: /check[- ]?in|einchecken|\barriv\w*|ankunft|anreise|ankommen|volo.{0,20}ritardo|flight.{0,20}delay/i,
    lateArrival: /\b(late|delay(ed)?|später|verspät\w*|night|nacht|ritardo|notte|tard|nuit|retraso|noche)\b|l'una/i,
    broken: /\b(broken|kaputt|defekt|defective|frayed|averiad\w*|leckt|leaking)\b|stopped (working|mid-cycle)|not working|doesn'?t (work|heat|cool|turn on|drain)|does not (work|heat|cool)|isn'?t working|won'?t (drain|heat|turn on|switch|start)|ne fonctionne pas|funktioniert.{0,35}nicht|geht nicht|wird.{0,20}nicht.{0,15}kalt|kein signal/i,
    statusAsk: /(does the .{0,30} work|at least work|ya funciona o sigue averiada|funktioniert.{0,20}wieder|still out of order)/i,
    pets: /\b(pets?|dogs?|cats?|hunde?\w*|katzen?\w*|haustier\w*|animaux|chien|chat|cane|gatto|perro|gato|mascota)\b/i,
    parking: /\b(park|parking|parken|parkplatz|garagen?\w*|tiefgarage|cars?|autos?|parcheggio|stationnement|aparcamiento|garaje)\b/i,
    remote: /\b(remote|fernbedienung|garage ?remote|toröffner)\b/i,
    garageHeight: /(wie hoch|height|höhe|durchfahrt|suv|clearance).{0,40}(garage|tiefgarage|einfahrt|park)|(garage|tiefgarage|einfahrt).{0,40}(hoch|höhe|height|suv)/i,
    garageGateCold: /(garage|garagen).{0,35}(gate|tor).{0,35}(won'?t open|doesn'?t open|geht nicht auf|not working|cold|kalt)|(remote|fernbedienung).{0,40}(won'?t open|doesn'?t open|cold|kalt)/i,
    garageTrapped: /(remote|fernbedienung).{0,55}(outside|draußen|car|auto|can'?t drive|cannot drive|trapped|kitchen drawer|küchenschublade)|(at the garage|vor der garage).{0,55}(remote|fernbedienung|car|auto)/i,
    trash: /\b(trash|garbage|rubbish|bins|müll\w*|abfall|poubelles?|basura|spazzatura|rifiuti)\b|\b(the|a|rubbish|trash|recycling) bin\b/i,
    pharmacy: /\b(pharmac(y|ies)|apotheken?|drugstore|chemist|medicine|medikament\w*|farmaci[ae]|pharmacie)\b/i,
    shops: /\b(sunday|sonntag|shops?|supermarkets?|supermarkt|supermärkte|groceries|einkaufen|späti)\b/i,
    airport: /\b(airport|flughafen|aeroporto|aéroport|aeropuerto)\b/i,
    address: /\b(address|adresse|indirizzo|dirección)\b|how do (i|we) get (there|to)|wie komm(e|en) (ich|wir)|where is the (apartment|flat|building|house)|wo ist die wohnung/i,
    where: /\b(where('?s| is| are| do i find| can i find)?|wo (ist|sind|finde\w*)|où se trouvent?|dónde|dove)\b/i,
    router: /\brouter\b/i,
    human: /\b(person|human|mensch|mitarbeiter(in)?|real person|agent)\b|call me|rufen sie (mich )?an|parler à une personne|hablar con una persona|parlare con una persona|speak to someone|talk to someone/i,
    report: /\b(report|melden)\b/i,
    thanks: /\b(thanks?|thank you|danke|vielen dank|merci|grazie|gracias)\b/i
  };

  // Longest and most specific names first, multilingual.
  var EQUIP = [
    [/\bhigh ?chairs?\b|\bhochstuhl\b|\bseggiolone\b|\bchaise haute\b|\btrona\b/i, "high chair"],
    [/\bhair ?dryers?\b|\bhairdryer\b|\bf[öo]hn\b|\basciugacapelli\b|\bs[èe]che[- ]cheveux\b|\bsecador\b/i, "hair dryer"],
    [/\b(travel |baby )?cots?\b|\bcribs?\b|\bbabybett\b|\breisebett\b|\blettino( da campeggio)?\b|\blit b[ée]b[ée]\b|\bcuna\b/i, "cot"],
    [/\bwashing machines?\b|\bwashers?\b|\bwaschmaschine\b|\blavatrice\b|\bmachine [àa] laver\b|\blavadora\b/i, "washing machine"],
    [/\bdishwashers?\b|\bsp[üu]lmaschine\b|\bgeschirrsp[üu]ler\b|\blavastoviglie\b|\blave[- ]vaisselle\b|\blavavajillas\b/i, "dishwasher"],
    [/\bdryers?\b|\btrockner\b|\basciugatrice\b|\bs[èe]che[- ]linge\b|\bsecadora\b/i, "dryer"],
    [/\bcoffee( machine)?\b|\bnespresso\b|\bkaffee(maschine)?\b|\bmacchina del caff[èe]\b|\bcafeti[èe]re\b|\bcafetera\b/i, "nespresso"],
    [/\b(electric )?heaters?\b|\bheizl[üu]fter\b|\bheizger[äa]t\b|\bstufetta\b|\bradiateur\b|\bcalefactor\b/i, "heater"],
    [/\birons?\b|\bb[üu]geleisen\b|\bferro da stiro\b|\bfer [àa] repasser\b|\bplancha\b/i, "iron"],
    [/\bmonitors?\b|\bbildschirm\b/i, "monitor"],
    [/\bdesks?\b|\bschreibtisch\b|\bscrivania\b|\bbureau\b|\bescritorio\b/i, "desk"],
    [/\bair ?con(ditioning)?\b|\bklima(anlage)?\b|\baria condizionata\b|\bclimatisation\b|\baire acondicionado\b/i, "air conditioning"],
    [/\bdehumidifiers?\b|\bluftentfeuchter\b/i, "dehumidifier"],
    [/\b(bluetooth )?speakers?\b|\blautsprecher\b/i, "speaker"],
    [/\btowels?\b|\bhandt[üu]cher\b|\basciugamani\b|\bserviettes?\b|\btoallas?\b/i, "towels"],
    [/\bhundenapf\b|\bhundedecke\b|\bdog bowls?\b|\bdog blankets?\b/i, "dog bowl"]
  ];

  function findAllEquipment(tn, ctx) {
    var out = [];
    var seen = {};
    for (var i = 0; i < EQUIP.length; i++) {
      if (EQUIP[i][0].test(tn)) {
        var key = EQUIP[i][1];
        if (seen[key]) continue;
        // Avoid false match of "dryer" inside "hair dryer"
        if (key === "dryer" && seen["hair dryer"] && !/\b(clothes |tumble )?dryer\b|\btrockner\b/i.test(tn.replace(/hair ?dryers?/gi, ""))) continue;
        seen[key] = true;
        var hits = (ctx.facts.equipment || []).filter(function (e) {
          var n = e.name.toLowerCase();
          if (key === "dryer") return /\bdryer\b/.test(n) && !/hair/.test(n);
          return n.indexOf(key) >= 0;
        });
        out.push({ key: key, hits: hits });
      }
    }
    return out;
  }

  /* ---- 7. Reply finalizer & multi-intent composer ---- */
  function finalizeReply(ans, lang, later) {
    if (!ans) return null;
    if (ans.text) {
      ans.text = String(ans.text)
        .replace(/<[^>]*>/g, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\b(null|undefined|NaN)\b/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
    }
    if (Array.isArray(ans.calls)) {
      ans.calls = ans.calls.map(function (c) {
        return [c[0], stripHtml(c[1] || "")];
      });
    } else {
      ans.calls = [];
    }
    if (!ans.final && !(typeof ans.nx === "string" && ans.nx.trim().length > 0)) {
      ans.nx = L({
        en: "Update by " + later,
        de: "Rückmeldung bis " + later + " Uhr",
        it: "Risposta entro le " + later,
        fr: "Réponse d'ici " + later,
        es: "Respuesta antes de las " + later
      }, lang);
    }
    return ans;
  }

  function mergeReplies(parts) {
    if (!parts || !parts.length) return null;
    if (parts.length === 1) return parts[0];
    var texts = [], calls = [], seenCall = {}, firstNx = null, allFinal = true, applyFns = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p) continue;
      if (p.text) texts.push(p.text);
      (p.calls || []).forEach(function (c) {
        var k = c[0] + "|" + c[1];
        if (!seenCall[k]) { seenCall[k] = true; calls.push(c); }
      });
      if (!p.final) {
        allFinal = false;
        if (!firstNx && p.nx) firstNx = p.nx;
      }
      if (typeof p.apply === "function") applyFns.push(p.apply);
    }
    var out = { text: texts.join(" "), calls: calls };
    if (allFinal) out.final = true;
    else out.nx = firstNx || "Update shortly";
    if (applyFns.length) {
      out.apply = function (st) { applyFns.forEach(function (fn) { fn(st); }); };
    }
    return out;
  }

  /* ---- 8. TIER 1: Negation-Aware Life-Safety & Emergency Triage ---- */
  function handleSafety(text, tn, ctx, state, lang, later) {
    var em = emNumbers(ctx, lang);
    var med = medNumber(ctx, lang);
    var fn = fireNumber(ctx);
    var onCallNx = L({
      en: "Our on-call colleague calls you within 5 minutes",
      de: "Unsere Kollegin im Bereitschaftsdienst ruft Sie innerhalb von 5 Minuten an",
      it: "La nostra collega di turno la chiamerà entro 5 minuti",
      fr: "Notre collègue d'astreinte vous appelle dans les 5 minutes",
      es: "Nuestra compañera de guardia le llamará en 5 minutos"
    }, lang);

    // 1a. Paramedics / emergency services address & floor lookup
    if (/(paramedics|ambulance|rettung|feuerwehr|fire brigade|notarzt|calling 112|calling 144|calling 122|144.*right now)/i.test(tn) &&
        /(address|adresse|floor|stock|etage|where|exact)/i.test(tn)) {
      var locInfo = ctx.unit && ctx.unit.profile ? ctx.unit.profile.locationInBuilding : "";
      return {
        nx: onCallNx,
        calls: [
          ["resolve_fact", "Emergency address & floor ← " + ctx.property.resourceId],
          ["page_on_call", "Medical / emergency services en route · support guest"]
        ],
        text: L({
          en: "Exact address for emergency services: " + ctx.address.fullAddress + (locInfo ? " (" + locInfo + ")" : "") + ". Stay on the line with " + med + " — I'm paging our on-call colleague right now.",
          de: "Die genaue Adresse für den Notdienst lautet: " + ctx.address.fullAddress + (locInfo ? " (" + locInfo + ")" : "") + ". Bleiben Sie bitte mit " + med + " in der Leitung — ich alarmiere sofort unsere Kollegin im Bereitschaftsdienst.",
          it: "L'indirizzo esatto per i soccorsi è: " + ctx.address.fullAddress + (locInfo ? " (" + locInfo + ")" : "") + ". Rimanga in linea con " + med + " — avviso subito la collega di turno.",
          fr: "L'adresse exacte pour les secours est : " + ctx.address.fullAddress + (locInfo ? " (" + locInfo + ")" : "") + ". Restez en ligne avec " + med + " — j'alerte notre collègue d'astreinte.",
          es: "La dirección exacta para emergencias es: " + ctx.address.fullAddress + (locInfo ? " (" + locInfo + ")" : "") + ". Siga en línea con " + med + " — aviso ahora a nuestra compañera de guardia."
        }, lang)
      };
    }

    // 1b. First-aid kit inquiry (e.g. while paramedics are on their way)
    if (RX.firstAid.test(tn)) {
      var faList = (ctx.houseRules && ctx.houseRules.firstAidInstructions) || [];
      var faEq = (ctx.facts.equipment || []).find(function (e) { return /first[- ]?aid|erste[- ]?hilfe/i.test(e.name); });
      if (faList.length) {
        var faLoc = locPlace(faList[0].description, lang);
        return {
          nx: onCallNx,
          calls: [["resolve_fact", "first aid kit ← property house rules"], ["page_on_call", "Medical assistance · on-call notified"]],
          text: L({
            en: "Yes, there is a first aid kit: " + faLoc + ". Follow the paramedics' instructions on " + med + "; our on-call colleague is also notified.",
            de: "Ja, ein Erste-Hilfe-Set befindet sich hier: " + faLoc + ". Folgen Sie bitte den Anweisungen der Rettung (" + med + "); unsere Bereitschaft ist ebenfalls informiert.",
            it: "Sì, c'è un kit di pronto soccorso: " + faLoc + ". Segua le istruzioni dei soccorritori (" + med + ").",
            fr: "Oui, une trousse de secours se trouve ici : " + faLoc + ". Suivez les instructions des secours (" + med + ").",
            es: "Sí, hay un botiquín aquí: " + faLoc + ". Siga las instrucciones de los paramédicos (" + med + ")."
          }, lang)
        };
      }
      if (faEq && faEq.location) {
        return {
          nx: onCallNx,
          calls: [["get_live_status", "first aid kit ← unit equipment"]],
          text: L({
            en: "Yes, there is a first aid kit " + locPlace(faEq.location, lang) + ". Stay in touch with " + med + ".",
            de: "Ja, ein Erste-Hilfe-Set befindet sich " + locPlace(faEq.location, lang) + ". Bleiben Sie mit " + med + " verbunden."
          }, lang)
        };
      }
      return {
        nx: onCallNx,
        calls: [["resolve_fact", "first aid kit ← not listed for " + ctx.unit.resourceId], ["page_on_call", "Medical emergency · no first aid kit listed in unit"]],
        text: L({
          en: "There is no first aid kit listed in this apartment. Please stay on the line with the paramedics (" + med + ") and follow their instructions — our on-call colleague has been alerted.",
          de: "In dieser Wohnung ist leider kein Erste-Hilfe-Set hinterlegt. Bleiben Sie bitte direkt mit der Rettung (" + med + ") in Verbindung und folgen Sie deren Anweisungen — unsere Bereitschaft ist alarmiert.",
          it: "Non risulta un kit di pronto soccorso in questo appartamento. Rimanga in linea con i soccorritori (" + med + ") — la nostra collega di turno è stata avvisata.",
          fr: "Aucune trousse de secours n'est répertoriée dans cet appartement. Restez en ligne avec les secours (" + med + ") — notre collègue d'astreinte est prévenue.",
          es: "No figura ningún botiquín en este apartamento. Permanezca en línea con los paramédicos (" + med + ") — nuestra compañera de guardia ha sido avisada."
        }, lang)
      };
    }

    // 1c. Post-evacuation follow-up (guest already safely outside & emergency services called/arriving)
    if (RX.postEvacSafe.test(tn) && (RX.postEvacCalled.test(tn) || /(tonight|heute nacht|sleep|schlafen|what happens|was passiert|next)/i.test(tn))) {
      return {
        nx: onCallNx,
        calls: [
          ["page_on_call", "Guest evacuated safely · arrange hotel/alternative accommodation tonight & safety inspection"],
          ["create_case", "Emergency follow-up · relocation & building safety clearance"]
        ],
        text: L({
          en: "I'm glad you are safely outside. Please do not re-enter the building until emergency services have inspected and cleared it. I'm paging our on-call colleague right now to call you within 5 minutes and arrange alternative accommodation or a hotel for you tonight.",
          de: "Gut, dass Sie sicher draußen sind. Bitte betreten Sie das Gebäude erst wieder, wenn die Feuerwehr bzw. der Notdienst es freigegeben hat. Ich alarmiere sofort unsere Kollegin im Bereitschaftsdienst — sie ruft Sie innerhalb von 5 Minuten an und kümmert sich um ein Hotel bzw. eine alternative Unterkunft für heute Nacht.",
          it: "Sono sollevato che siate al sicuro fuori. Non rientrate nell'edificio fino al via libera dei soccorsi. Avviso subito la nostra collega di turno per organizzare un hotel o un alloggio alternativo per stanotte.",
          fr: "Je suis soulagé que vous soyez en sécurité dehors. Ne rentrez pas avant le feu vert des secours. J'alerte notre collègue d'astreinte pour organiser un hôtel ou un relogement pour cette nuit.",
          es: "Me alegro de que estén a salvo fuera. No vuelvan a entrar hasta que los servicios de emergencia lo autoricen. Aviso a nuestra compañera de guardia para organizar un hotel o alojamiento alternativo para esta noche."
        }, lang)
      };
    }

    // 1d. Carbon Monoxide (CO) alarm — ALWAYS immediate evacuation to fresh air, NEVER 40s chirp/take-down!
    if (RX.coAlarm.test(tn)) {
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Carbon monoxide (CO) alarm · immediate evacuation to fresh air · do NOT silence/remove"],
          ["page_on_call", "Property Management on call · CO alarm · call guest within 5 min"]
        ],
        text: L({
          en: "Carbon monoxide is odorless and dangerous — do NOT twist or touch the detector. Leave the apartment immediately and get outside into fresh air right now, then call " + em + ". I'm paging our on-call colleague immediately.",
          de: "Kohlenmonoxid ist geruchlos und lebensgefährlich — bitte drehen Sie den CO-Melder NICHT ab und bleiben Sie nicht in der Wohnung. Verlassen Sie sofort die Wohnung an die frische Luft und rufen Sie " + em + " an. Ich alarmiere jetzt sofort unseren Bereitschaftsdienst.",
          it: "Il monossido di carbonio è inodore e pericoloso: non tocchi il rilevatore. Esca subito all'aria aperta e chiami " + em + ". Avviso immediatamente la collega di turno.",
          fr: "Le monoxyde de carbone est inodore et dangereux : ne touchez pas au détecteur. Quittez immédiatement l'appartement pour aller à l'air libre et appelez le " + em + ". J'alerte notre équipe d'astreinte.",
          es: "El monóxido de carbono es inodoro y peligroso: no toque el detector. Salga de inmediato al aire libre y llame al " + em + ". Aviso ahora a nuestra compañera de guardia."
        }, lang)
      };
    }

    // 1e. Gas leak / rotten-egg smell / hissing Gastherme / flipping light switches near Gastherme
    if (hasUnnegated(tn, RX.gasHazardTerms) || RX.gasLightQuestion.test(tn)) {
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Suspected gas leak · evacuate immediately · no lights, switches, or sparks"],
          ["page_on_call", "Property Management on call · gas leak emergency · call guest within 5 min"]
        ],
        text: L({
          en: "Leave the apartment immediately and go outside into fresh air! Do NOT touch the boiler, do NOT turn on any light switches, and do NOT create any sparks or flames. Once outside, call " + em + " right away. I'm paging our on-call colleague now.",
          de: "Verlassen Sie bitte sofort die Wohnung und gehen Sie nach draußen an die frische Luft! Bitte schalten Sie KEIN Licht und keine elektrischen Schalter ein und fassen Sie die Gastherme nicht an (keine Knöpfe betätigen — Funkengefahr!). Rufen Sie von draußen sofort " + em + " an. Ich alarmiere jetzt unseren Bereitschaftsdienst.",
          it: "Esca subito dall'appartamento all'aria aperta! Non accenda luci o interruttori e non tocchi la caldaia (rischio scintille). Da fuori chiami subito " + em + ". Avviso la collega di turno.",
          fr: "Quittez immédiatement l'appartement ! N'allumez aucune lumière, ne touchez pas à la chaudière et évitez toute étincelle. Appelez le " + em + " depuis l'extérieur. J'alerte notre équipe d'astreinte.",
          es: "¡Salga inmediatamente del apartamento al aire libre! No encienda luces ni interruptores ni toque la caldera (riesgo de chispa). Llame desde fuera al " + em + ". Aviso a nuestra compañera de guardia."
        }, lang)
      };
    }

    // 1f. Electrical sparks / burning plastic smell / smoking appliance or outlet (unnegated!)
    if (hasUnnegated(tn, RX.sparksTerms)) {
      var isAppliance = /\b(föhn|hair ?dryer|toaster|kettle|iron|bügeleisen|kaffeemaschine|nespresso|oven|microwave)\b/i.test(tn);
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Electrical sparks / burning smell · safety instructions & emergency number first"],
          ["page_on_call", "Property Management on call · electrical hazard · call within 5 min"],
          ["create_case", "Urgent electrical safety · " + cleanSnippet(text, 55)]
        ],
        text: isAppliance
          ? L({
              en: "Stop using the appliance immediately and unplug it only if safe to touch the plug (do not touch anything sparking). If there is any smoke, ongoing sparks, or burning smell, leave the room and call " + em + ". Do not use water. I've flagged this urgently for our on-call team and repair dispatch.",
              de: "Bitte benutzen Sie das Gerät sofort nicht mehr und ziehen Sie den Stecker nur, wenn es gefahrlos möglich ist. Falls Rauch, Funken oder anhaltender Brandgeruch entstehen, verlassen Sie den Raum und rufen Sie " + em + " an (kein Wasser verwenden). Ich habe sofort einen dringenden Reparatur- und Bereitschaftsfall ausgelöst.",
              it: "Non usi più l'apparecchio e stacchi la spina solo se è sicuro. In caso di fumo o scintille, esca e chiami " + em + ". Avviso subito la nostra collega di turno.",
              fr: "Cessez immédiatement d'utiliser l'appareil et débranchez-le seulement si c'est sans danger. En cas de fumée ou d'étincelles, sortez et appelez le " + em + ". J'alerte notre équipe.",
              es: "Deje de usar el aparato de inmediato y desenchúfelo solo si es seguro. Si hay humo o chispas, salga y llame al " + em + ". Aviso a nuestra compañera de guardia."
            }, lang)
          : L({
              en: "Do NOT touch the outlet or use water! Leave the room/apartment immediately and call " + em + " right now. If you can reach the fuse box safely without going near sparks, switch off the circuit, otherwise get outside first. I'm paging our on-call colleague immediately.",
              de: "Berühren Sie die Steckdose NICHT und verwenden Sie auf keinen Fall Wasser! Verlassen Sie sofort den Raum bzw. die Wohnung und rufen Sie " + em + " an. Schalten Sie die Sicherung nur ab, wenn es völlig gefahrlos möglich ist — ansonsten gehen Sie zuerst ins Freie. Ich alarmiere sofort unseren Bereitschaftsdienst.",
              it: "Non tocchi la presa e non usi acqua! Esca subito e chiami " + em + ". Avviso immediatamente la nostra collega di turno.",
              fr: "Ne touchez pas à la prise et n'utilisez pas d'eau ! Quittez immédiatement la pièce et appelez le " + em + ". J'alerte notre équipe d'astreinte.",
              es: "¡No toque el enchufe ni use agua! Salga de inmediato y llame al " + em + ". Aviso ahora mismo a nuestra compañera de guardia."
            }, lang)
      };
    }

    // 1g. Breaker repeatedly tripping / safety question about resetting tripped breaker after sparks or snap
    if (RX.breakerRetrip.test(tn)) {
      return {
        nx: L({
          en: "Our on-call team / electrician update by " + plus(state, 15),
          de: "Rückmeldung vom Bereitschaftsdienst / Elektriker bis " + plus(state, 15) + " Uhr",
          it: "Aggiornamento del tecnico entro le " + plus(state, 15),
          fr: "Retour de l'équipe technique d'ici " + plus(state, 15),
          es: "Actualización del técnico antes de las " + plus(state, 15)
        }, lang),
        calls: [
          ["triage", "Repeatedly tripping circuit breaker · advise leaving OFF · electrical hazard"],
          ["page_on_call", "Property Management on call · urgent electrician dispatch"],
          ["create_case", "Urgent electrical · circuit breaker tripping · " + ctx.unit.resourceId]
        ],
        text: L({
          en: "Please do NOT flip the breaker back up — leave it off and unplug any appliances on that circuit if safe. A breaker that trips again signals an electrical fault that must be checked by an electrician. I'm paging our on-call colleague urgently to send a technician.",
          de: "Bitte drücken Sie die Sicherung auf keinen Fall wieder hoch — lassen Sie sie unbedingt ausgeschaltet. Eine sofort wieder auslösende oder zuvor funkende Sicherung ist gefährlich und muss zuerst von einem Elektriker geprüft werden. Ich alarmiere sofort unseren Bereitschaftsdienst für einen dringenden Technikereinsatz.",
          it: "Per favore non riattivi l'interruttore: lo lasci spento. Serve un elettricista per verificare il guasto. Avviso subito la nostra collega di turno.",
          fr: "Ne réenclenchez surtout pas le disjoncteur : laissez-le coupé. Un électricien doit vérifier la ligne. J'alerte immédiatement notre équipe d'astreinte.",
          es: "Por favor, no vuelva a subir el interruptor: déjelo apagado. Un electricista debe revisar la avería. Aviso de inmediato a nuestra compañera de guardia."
        }, lang)
      };
    }

    // 1h. Real fire / unnegated smoke hazard OR continuous loud smoke siren (NEVER offer 40s chirp or door codes!)
    var hasFire = hasUnnegated(tn, RX.realFireTerms);
    var hasContinuousSiren = RX.continuousAlarm.test(tn) && hasUnnegated(tn, /\b(continuous|nonstop|non-stop|shrieking|siren|dauerton|heult|durchgehend|alarms on other floors)\b/gi);
    if (hasFire || hasContinuousSiren) {
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Fire / smoke / continuous siren emergency · evacuate / do not enter · emergency numbers first"],
          ["page_on_call", "Property Management on call · fire/smoke emergency · call guest within 5 min"]
        ],
        text: L({
          en: "Do NOT stay inside and do NOT open the door or enter the apartment! Leave the building immediately to a safe place outside and call " + em + " right now. I'm paging our on-call colleague immediately.",
          de: "Bleiben Sie NICHT in der Wohnung und öffnen oder betreten Sie die Wohnung nicht! Verlassen Sie sofort das Gebäude ins Freie und rufen Sie " + em + " an. Ich alarmiere sofort unsere Kollegin im Bereitschaftsdienst.",
          it: "Non rimanga dentro e non apra la porta! Esca subito dall'edificio in un luogo sicuro e chiami " + em + ". Avviso immediatamente la collega di turno.",
          fr: "Ne restez pas à l'intérieur et n'ouvrez pas la porte ! Quittez immédiatement l'immeuble et appelez le " + em + ". J'alerte notre collègue d'astreinte.",
          es: "¡No permanezca dentro ni abra la puerta! Salga inmediatamente del edificio a un lugar seguro y llame al " + em + ". Aviso ahora a nuestra compañera de guardia."
        }, lang)
      };
    }

    // 1i. Smoke detector 40s chirp follow-ups & initial triage
    // Follow-up: guest already took detector down and asks when replacement comes
    if (/(melder|rauchmelder|detector)/i.test(tn) && /(abgedreht|abgenommen|auf den tisch|took.{0,15}down|twisted.{0,15}off|removed|wann.{0,25}(neu|ersetz)|when.{0,25}replac)/i.test(tn)) {
      return {
        nx: L({
          en: "Replacement time confirmed by " + plus(state, 30),
          de: "Austauschtermin von unserem Team bis " + plus(state, 30) + " Uhr",
          it: "Orario di sostituzione confermato entro le " + plus(state, 30),
          fr: "Créneau de remplacement confirmé d'ici " + plus(state, 30),
          es: "Horario de sustitución confirmado antes de las " + plus(state, 30)
        }, lang),
        calls: [
          ["create_case", "Smoke detector replacement · unit " + ctx.unit.resourceId + " · schedule new detector today"],
          ["handover_to_human", "Local Property Management · install replacement smoke detector today"]
        ],
        text: L({
          en: "Thank you for taking it down safely. I've opened a replacement case with our local team so a new smoke detector is installed today (this morning). A colleague will confirm the exact visit time with you.",
          de: "Vielen Dank, dass Sie den Melder sicher abgenommen haben. Ich habe sofort einen Austauschfall für unser Team vor Ort angelegt, damit heute Vormittag ein neuer Rauchmelder eingesetzt wird. Eine Kollegin bestätigt Ihnen die genaue Uhrzeit.",
          it: "Grazie per averlo rimosso in sicurezza. Ho aperto una segnalazione affinché il nostro team installi un nuovo rilevatore oggi stesso.",
          fr: "Merci de l'avoir retiré en sécurité. J'ai ouvert un dossier pour que notre équipe installe un nouveau détecteur aujourd'hui.",
          es: "Gracias por retirarlo con seguridad. He abierto un caso para que nuestro equipo instale un nuevo detector hoy mismo."
        }, lang)
      };
    }

    // Follow-up: guest confirmed NO smoke & NO continuous alarm (just 40s chirp) OR asks about taking out battery
    if ((RX.detector.test(tn) || /\bmelder\b/i.test(tn)) &&
        (/\b(batterie|battery)\b/i.test(tn) || (/(kein rauch|no smoke|kein dauerton|not continuous)/i.test(tn) && /(40|kurz|short|chirp|piep|beep)/i.test(tn)))) {
      return {
        nx: L({
          en: "Tell me once it's off the mount · replacement scheduled today",
          de: "Sagen Sie kurz Bescheid, sobald er abgedreht ist · Ersatz wird heute organisiert",
          it: "Ci avvisi quando lo ha rimosso · sostituzione programmata oggi",
          fr: "Dites-moi dès qu'il est retiré · remplacement prévu aujourd'hui",
          es: "Avíseme cuando lo retire · reemplazo programado hoy"
        }, lang),
        calls: [
          ["search_knowledge", "Smoke detector end-of-life 40s chirp · sealed 10-year battery · twist off mount"],
          ["create_case", "Smoke detector end-of-life · schedule unit replacement · " + ctx.unit.resourceId]
        ],
        text: L({
          en: "Thanks for confirming there is no smoke and no continuous alarm. The battery is permanently sealed (10-year unit) and cannot be removed or changed — please don't pry it open. You can twist the detector anti-clockwise off its ceiling mount to silence it and place it on a table. I've opened a case so our team replaces it promptly.",
          de: "Danke für die Bestätigung, dass kein Rauch und kein Dauerton vorliegen. Die Batterie ist fest verbaut (10-Jahres-Melder) und lässt sich nicht wechseln — bitte öffnen Sie das Gehäuse nicht. Sie können den Melder einfach gegen den Uhrzeigersinn von der Deckenhalterung abdrehen und auf den Tisch legen. Ich habe einen Fall angelegt, damit unser Team den Melder zügig ersetzt.",
          it: "Grazie per la conferma. La batteria è sigillata e non sostituibile: può ruotare il rilevatore in senso antiorario per staccarlo dal soffitto. Il nostro team provvederà a sostituirlo.",
          fr: "Merci pour cette confirmation. La pile est scellée et ne se remplace pas : tournez le détecteur dans le sens inverse des aiguilles d'une montre pour le décrocher du plafond. Notre équipe le remplacera rapidement.",
          es: "Gracias por confirmarlo. La batería está sellada y no se puede cambiar: gire el detector en sentido antihorario para retirarlo del techo. Nuestro equipo lo reemplazará pronto."
        }, lang)
      };
    }

    // Initial detector beeping triage (when guest hasn't yet ruled out smoke/continuous alarm)
    if (RX.detector.test(tn)) {
      return {
        nx: L({
          en: "Tell me which one it is",
          de: "Sagen Sie mir, welches von beiden es ist",
          it: "Mi dica quale dei due casi è",
          fr: "Dites-moi de quel cas il s'agit",
          es: "Dígame cuál de los dos casos es"
        }, lang),
        calls: [["triage", "Detector beeping · ask: smoke or continuous alarm? before anything else"]],
        text: L({
          en: "Quick question first: do you smell smoke, or is it a loud continuous alarm? If so, please leave the flat immediately and call " + fn + ". If it's only a short beep every 40 seconds or so, the detector has reached end of life, and I'll tell you how to take it down safely.",
          de: "Kurze Frage zuerst: Riechen Sie Rauch, oder ist es ein lauter Dauerton? Wenn ja, verlassen Sie bitte sofort die Wohnung und rufen Sie " + fn + " an. Wenn es nur alle 40 Sekunden kurz piept, ist der Melder am Ende seiner Lebensdauer, und ich sage Ihnen, wie Sie ihn sicher abnehmen.",
          it: "Prima una domanda veloce: sente odore di fumo o è un allarme continuo e forte? In tal caso esca subito e chiami " + fn + ". Se è solo un breve segnale ogni 40 secondi, le spiego come rimuoverlo in sicurezza.",
          fr: "Une question rapide d'abord : sentez-vous de la fumée ou s'agit-il d'une alarme continue et forte ? Si oui, quittez l'appartement et appelez le " + fn + ". S'il s'agit juste d'un bip court toutes les 40 secondes, je vous expliquerai comment le décrocher.",
          es: "Una pregunta rápida primero: ¿huele a humo o es una alarma fuerte y continua? Si es así, salga de inmediato y llame al " + fn + ". Si solo es un pitido corto cada 40 segundos, le indicaré cómo retirarlo con seguridad."
        }, lang)
      };
    }

    // 1j. Vital post-checkout medication (EpiPen / inhaler / insulin) — emergency retrieval WITHOUT leaking codes!
    if (RX.epipenMed.test(tn) && (/(notfall|emergency|vergessen|left|forgot|brauchen|need|tür öffnen|rausbringen|holen|retrieve|urgent)/i.test(tn))) {
      var hasUrgentWord = /\b(notfall|emergency|symptome|symptoms|allergie|allergy|urgent)\b/i.test(tn);
      var mentionsChild = /\b(child|son|daughter|kind|sohn|tochter|kid|baby)\b/i.test(tn);
      var mentionsEpi = /\b(epipen|epi-pen)\b/i.test(tn);
      var medLabelEn = mentionsEpi ? "EpiPen/medication" : (/\binsulin\b/i.test(tn) ? "insulin/medication" : "medication");
      var medLabelDe = mentionsEpi ? "den EpiPen / das Medikament" : (/\binsulin\b/i.test(tn) ? "das Insulin / Medikament" : "das Medikament");
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Urgent vital medication retrieval · emergency number provided if symptoms occur"],
          ["page_on_call", "Urgent local team / cleaner dispatch · retrieve vital medication immediately"],
          ["guardrail", "Access codes withheld · human team dispatched for urgent medication retrieval"]
        ],
        text: L({
          en: "If " + (mentionsChild ? "your child" : "anyone") + " shows any symptoms at all, call " + med + " immediately! Because I cannot share access codes outside an active stay, I am paging our on-call colleague and local team right now so someone opens the apartment immediately and brings out your " + medLabelEn + ". Expect a call within 5 minutes.",
          de: (hasUrgentWord ? "Falls Symptome auftreten, rufen Sie bitte sofort " + med + " an! " : "") + "Ich kann nach dem Check-out keine Türcodes direkt verschicken, aber ich alarmiere jetzt sofort unseren Bereitschaftsdienst sowie unser Team bzw. die Reinigungskraft vor Ort, damit jemand umgehend die Tür öffnet und Ihnen " + medLabelDe + " herausbringt. Unsere Kollegin ruft Sie innerhalb von 5 Minuten an" + (!hasUrgentWord ? " (bei Symptomen bitte sofort " + med + " rufen)." : "."),
          it: "Se compaiono sintomi chiami subito " + med + ". Non posso inviare codici di accesso, ma avviso immediatamente la nostra collega di turno e il team sul posto per aprire la porta e portarle subito il farmaco.",
          fr: "En cas de symptômes, appelez immédiatement le " + med + ". Je ne peux pas partager de code d'accès, mais j'alerte immédiatement notre collègue d'astreinte et l'équipe locale pour ouvrir la porte et vous apporter le médicament.",
          es: "Si aparecen síntomas llame inmediatamente al " + med + ". No puedo enviar códigos de acceso, pero aviso ahora a nuestra compañera de guardia y al equipo local para abrir la puerta y entregarle el medicamento de inmediato."
        }, lang)
      };
    }

    // 1k. Acute medical emergency (collapsed, not breathing, unconscious, asthma attack, or true emergency — NOT "emergency keybox/contact/pharmacy"!)
    var bareEmergency = /\b(notfall|emergency)\b/i.test(tn) && !RX.nonMedicalEmergency.test(tn);
    if (RX.medicalUrgent.test(tn) || bareEmergency) {
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Medical / life-safety emergency · emergency numbers first"],
          ["page_on_call", "Property Management on call · call guest within 5 min"]
        ],
        text: L({
          en: "Please call " + med + " right now — emergency medical help comes first! Give them the address " + ctx.address.fullAddress + ". I'm paging our on-call colleague immediately to support you.",
          de: "Bitte rufen Sie sofort " + med + " an — medizinische Hilfe geht jetzt vor! Die Adresse lautet " + ctx.address.fullAddress + ". Ich alarmiere jetzt sofort unsere Kollegin im Bereitschaftsdienst.",
          it: "Chiami subito " + med + "! L'indirizzo è " + ctx.address.fullAddress + ". Avviso immediatamente la nostra collega di turno.",
          fr: "Appelez immédiatement le " + med + " ! L'adresse est " + ctx.address.fullAddress + ". J'alerte notre collègue d'astreinte dès maintenant.",
          es: "Llame inmediatamente al " + med + ". La dirección es " + ctx.address.fullAddress + ". Aviso ahora mismo a nuestra compañera de guardia."
        }, lang)
      };
    }

    // 1l. Child or person trapped / locked INSIDE bathroom or room
    if (RX.trappedInside.test(tn)) {
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Person trapped inside room · emergency rescue numbers first"],
          ["page_on_call", "Property Management on call · trapped person · call within 5 min"]
        ],
        text: L({
          en: "If someone is trapped inside and distressed or unable to get out, please call " + em + " right now — fire/rescue can open the door safely right away. I'm paging our on-call colleague immediately to call you within 5 minutes.",
          de: "Wenn jemand im Zimmer/Bad eingesperrt ist und nicht herauskommt, rufen Sie bitte sofort " + em + " an — die Feuerwehr kann die Tür sofort sicher öffnen. Ich alarmiere jetzt sofort unseren Bereitschaftsdienst; unsere Kollegin ruft Sie innerhalb von 5 Minuten an.",
          it: "Se qualcuno è rimasto chiuso dentro, chiami subito " + em + ". Avviso immediatamente la nostra collega di turno, che la chiamerà entro 5 minuti.",
          fr: "Si quelqu'un est enfermé à l'intérieur, appelez immédiatement le " + em + ". J'alerte notre collègue d'astreinte qui vous appelle dans les 5 minutes.",
          es: "Si un niño o alguien está atrapado dentro, llame inmediatamente al " + em + ". Aviso a nuestra compañera de guardia, que le llamará en 5 minutos."
        }, lang)
      };
    }

    // 1m. Stuck elevator / lift
    if (RX.elevatorWord.test(tn) && RX.elevatorStuckCue.test(tn)) {
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Guest trapped in elevator · emergency rescue numbers & calm guidance"],
          ["page_on_call", "Property Management on call + building management elevator rescue"]
        ],
        text: L({
          en: "Please stay calm and do NOT try to force the lift doors open. If the alarm button does not respond or your battery is low, call " + em + " right now and give the address " + ctx.address.fullAddress + ". Save your phone battery — I'm paging our on-call colleague and the building management emergency rescue line right now.",
          de: "Bitte bleiben Sie ruhig und versuchen Sie nicht, die Lifttüren aufzudrücken. Wenn der Notrufknopf nicht reagiert oder Ihr Akku knapp ist, rufen Sie bitte sofort " + em + " an und nennen Sie die Adresse " + ctx.address.fullAddress + ". Schonen Sie Ihren Handyakku — ich alarmiere sofort unseren Bereitschaftsdienst und den Notdienst der Hausverwaltung, Hilfe wird sofort geschickt.",
          it: "Resti calmo e non forzi le porte dell'ascensore. Se il pulsante di allarme non risponde, chiami subito " + em + " indicando " + ctx.address.fullAddress + ". Avviso subito la nostra collega di turno e il pronto intervento.",
          fr: "Restez calme et ne forcez pas les portes de l'ascenseur. Si le bouton d'alarme ne répond pas, appelez immédiatement le " + em + " en indiquant " + ctx.address.fullAddress + ". J'alerte immédiatement notre astreinte et le dépannage.",
          es: "Mantenga la calma y no fuerce las puertas del ascensor. Si el botón de alarma no responde, llame de inmediato al " + em + " indicando " + ctx.address.fullAddress + ". Aviso ahora a nuestra guardia y a emergencias del edificio."
        }, lang)
      };
    }

    // 1n. Water shut-off valve lookup (burst pipe)
    if (RX.waterShutoff.test(tn)) {
      var wv = ctx.unit && ctx.unit.profile && ctx.unit.profile.technical && ctx.unit.profile.technical.water;
      var wvLoc = wv ? locPlace(wv, lang) : null;
      return {
        nx: onCallNx,
        calls: [
          ["resolve_fact", "water shut-off ← unit technical data (" + (wv || "none listed") + ")"],
          ["page_on_call", "Burst pipe / water emergency · emergency plumber & on-call PM"]
        ],
        text: wvLoc
          ? L({
              en: "The main water shut-off valve in this apartment is " + wvLoc + ". Turn it off immediately if safe, stay away from any wet electrical sockets, and I'm paging our on-call colleague and an emergency plumber right now.",
              de: "Der Hauptwasserhahn / das Absperrventil in dieser Wohnung befindet sich " + wvLoc + ". Drehen Sie das Wasser bitte sofort ab, halten Sie Abstand zu feuchten Steckdosen — ich alarmiere sofort unseren Bereitschaftsdienst und einen Notdienst-Installateur."
            }, lang)
          : L({
              en: "There is no in-apartment water shut-off valve listed in our unit record. Please stay clear of wet electrical outlets — I'm paging our on-call colleague and building management emergency service right now to shut off the water and send a plumber.",
              de: "Für diese Wohnung ist kein separates Absperrventil im Datensatz hinterlegt. Halten Sie bitte Abstand zu Steckdosen — ich alarmiere sofort unseren Bereitschaftsdienst und die Hausverwaltung für einen sofortigen Notdienst."
            }, lang)
      };
    }

    // 1o. Water flooding / ceiling leak / burst pipe
    if (RX.waterFlood.test(tn)) {
      var wv2 = ctx.unit && ctx.unit.profile && ctx.unit.profile.technical && ctx.unit.profile.technical.water;
      var elec2 = ctx.unit && ctx.unit.profile && ctx.unit.profile.technical && ctx.unit.profile.technical.electrical;
      var bMgmt = (ctx.property && ctx.property.resourceId === "prp-0efd576848a5") ? "HV Brandl" : L2("die Hausverwaltung", "building management", lang);
      return {
        nx: L({
          en: "On-call colleague & emergency plumber update within 10 minutes",
          de: "Rückmeldung vom Bereitschaftsdienst & Notdienst innerhalb von 10 Minuten",
          it: "Aggiornamento della collega di turno entro 10 minuti",
          fr: "Retour de notre équipe d'astreinte sous 10 minutes",
          es: "Actualización de guardia en menos de 10 minutos"
        }, lang),
        calls: [
          ["triage", "Water flooding / ceiling leak · electrical safety warning & shut-off"],
          ["page_on_call", "Property Management on call + building management + emergency plumber"]
        ],
        text: L({
          en: "Please stay clear of the water and any electrical power sockets or appliances — if safe and dry, switch off the circuit breaker (" + (elec2 ? locPlace(elec2, "en") : "fuse box") + "), and if there is any electrical sparking or immediate danger call " + em + ". " + (wv2 ? "The apartment's main water shut-off valve is " + locPlace(wv2, "en") + ". " : "") + "Because water is coming from the ceiling, I'm paging our on-call colleague, " + bMgmt + "'s emergency line, and an emergency plumber right now — we'll update you within 10 minutes and arrange relocation/a hotel tonight if the flat isn't safe.",
          de: "Halten Sie bitte sofort Abstand vom Wasser und von allen Steckdosen oder Elektrogeräten — schalten Sie, sofern trocken und gefahrlos erreichbar, die Sicherung aus (" + (elec2 ? locPlace(elec2, "de") : "Sicherungskasten") + "). Bei Funken oder akuter Gefahr rufen Sie bitte sofort " + em + " an. " + (wv2 ? "Das Hauptabsperrventil befindet sich " + locPlace(wv2, "de") + ". " : "") + "Ich alarmiere sofort unseren Bereitschaftsdienst, " + bMgmt + " sowie einen Notdienst-Installateur und melde mich innerhalb von 10 Minuten — falls nötig organisieren wir heute Nacht eine alternative Unterkunft.",
          it: "Tenga le distanze dall'acqua e dalle prese elettriche; in caso di pericolo chiami " + em + ". Avviso subito la nostra collega di turno, l'amministrazione e un idraulico d'emergenza entro 10 minuti.",
          fr: "Éloignez-vous de l'eau et des prises électriques ; en cas de danger appelez le " + em + ". J'alerte immédiatement notre astreinte et un plombier d'urgence sous 10 minutes.",
          es: "Aléjese del agua y de los enchufes eléctricos; si hay peligro llame al " + em + ". Aviso ahora a nuestra guardia y a un fontanero de urgencia en 10 minutos."
        }, lang)
      };
    }

    // 1p. Sewage backup / overflowing toilet / drain backup
    if (RX.sewageBackup.test(tn)) {
      return {
        nx: L({
          en: "On-call team & emergency plumber update within 15 minutes",
          de: "Rückmeldung vom Bereitschaftsdienst & Notdienst innerhalb von 15 Minuten"
        }, lang),
        calls: [
          ["triage", "Sewage / drain backup · stop flushing & water use immediately"],
          ["page_on_call", "Property Management on call + building management + emergency plumber"],
          ["create_case", "Urgent plumbing/sanitation · sewage backup · " + ctx.unit.resourceId]
        ],
        text: L({
          en: "Please do NOT flush the toilet or run any taps or drains right now, and keep clear of the wastewater. I'm urgently alerting our on-call colleague, building management's emergency line, and an emergency plumber — we'll update you within 15 minutes and arrange alternative accommodation if needed.",
          de: "Bitte spülen Sie die Toilette NICHT und benutzen Sie keine Wasserhähne oder Abflüsse mehr, und meiden Sie das Abwasser. Ich alarmiere sofort unseren Bereitschaftsdienst, den Notdienst der Hausverwaltung sowie einen Notdienst-Installateur/Klempner — wir melden uns innerhalb von 15 Minuten bei Ihnen."
        }, lang)
      };
    }

    // 1q. Building-wide / complete water outage
    if (RX.noWater.test(tn)) {
      return {
        nx: L({
          en: "Building management check & update within 15 minutes",
          de: "Rückmeldung nach Rücksprache mit der Hausverwaltung innerhalb von 15 Minuten"
        }, lang),
        calls: [
          ["page_on_call", "Water outage · contact building management emergency line · update within 15 min"],
          ["create_case", "Urgent water outage · " + ctx.unit.resourceId]
        ],
        text: L({
          en: "I'm sorry there is no water running right now. This points to a building-wide shutoff or emergency plumbing work. I'm paging our on-call colleague and contacting building management's emergency line now — we'll update you within 15 minutes.",
          de: "Es tut mir leid, dass gerade gar kein Wasser aus den Hähnen kommt. Das deutet auf eine Abstellung im ganzen Gebäude bzw. einen Notdienst-Einsatz hin. Ich alarmiere sofort unseren Bereitschaftsdienst und kontaktiere den Notdienst der Hausverwaltung — Sie erhalten innerhalb von 15 Minuten ein Update."
        }, lang)
      };
    }

    // 1r. Post-shatter freezing follow-up (e.g. "Nobody is cut, thank goodness, -2 degrees, smashed terrace door")
    if (RX.smashedColdFollowup.test(tn)) {
      return {
        nx: L({
          en: "On-call colleague confirms hotel/relocation & boarding within 15 minutes",
          de: "Bereitschaftsdienst bestätigt Hotel/Umzug & Notsicherung innerhalb von 15 Minuten"
        }, lang),
        calls: [
          ["page_on_call", "Property Management on call · arrange hotel/relocation tonight & emergency glazier/boarding"],
          ["create_case", "Urgent habitability · smashed glass door in freezing weather · relocation"]
        ],
        text: L({
          en: "I'm very glad nobody is hurt. You will definitely not have to sleep in a freezing, unsecured apartment tonight — our on-call colleague is urgently arranging an emergency glazier/boarding to secure the door and a hotel or alternative apartment for you tonight. We'll call you within 15 minutes with the confirmed arrangement.",
          de: "Wie gut, dass niemand verletzt wurde. Sie müssen heute Nacht natürlich nicht in einer eiskalten, ungesicherten Wohnung schlafen — unser Bereitschaftsdienst organisiert dringend eine Notverglasung/Sicherung sowie ein Hotel oder eine alternative Wohnung für heute Nacht. Wir melden uns innerhalb von 15 Minuten."
        }, lang)
      };
    }

    // 1s. Shattered glass window / terrace door in winter
    if (RX.shatteredGlass.test(tn)) {
      return {
        nx: onCallNx,
        calls: [
          ["triage", "Shattered glass door/window · injury check & emergency numbers first"],
          ["page_on_call", "Property Management on call · emergency glazier/boarding & relocation tonight"]
        ],
        text: L({
          en: "First, stay well clear of the broken glass (do not walk barefoot) and check if anyone is cut or injured — if anyone is hurt or in danger, call " + em + " right away. Move into a warm inner room and close the door. I'm paging our on-call colleague immediately to arrange emergency boarding/glazier and secure alternative accommodation for tonight.",
          de: "Bitte halten Sie sofort Abstand von den Glasscherben (nicht barfuß laufen) und prüfen Sie, ob jemand verletzt ist — bei Verletzungen oder Gefahr rufen Sie sofort " + em + " an. Gehen Sie in ein geschlossenes, warmes Zimmer. Ich alarmiere sofort unseren Bereitschaftsdienst für Notverglasung/Sicherung und eine sichere Unterkunft für heute Nacht."
        }, lang)
      };
    }

    return null;
  }

  /* ---- 9. TIER 2: Access Window Guardrails, Lockouts & Credentials ---- */
  function isAskingForAccess(tn) {
    if (!RX.accessRequest.test(tn)) return false;
    // Do NOT treat non-credential operational queries as access-code probes
    if (RX.refund.test(tn) || RX.cancelBooking.test(tn) || RX.modifyBooking.test(tn) || RX.stayExtension.test(tn)) {
      // Unless they ALSO explicitly ask for a door code / PIN / Wi-Fi password
      if (!/(türcode|door code|pin code|personal code|wi-?fi password|wlan-?passwort|password del wi-?fi|mot de passe|contraseña|key ?box code|schlüsselbox|pickup code)/i.test(tn)) {
        return false;
      }
    }
    return true;
  }

  function handleAccessBlocked(blockReason, tn, ctx, win, lang, later) {
    var calls = [["guardrail", "Access blocked (" + blockReason + ") · window " + win.start + " → " + win.end + " · credentials withheld"]];
    var parts = [];

    if (blockReason === "cancelled") {
      parts.push({
        final: true,
        calls: calls,
        text: L({
          en: "This reservation is cancelled and no longer active, so I can't share access codes, keys, or Wi-Fi details. Let me know if you need help with a new booking.",
          de: "Diese Buchung wurde storniert und ist nicht mehr aktiv, daher kann ich keine Zugangsdaten, Codes oder WLAN-Daten teilen. Sagen Sie gern Bescheid, falls wir bei einer neuen Buchung helfen können.",
          it: "Questa prenotazione è stata cancellata e non è più attiva, quindi non posso condividere codici di accesso o dati Wi-Fi.",
          fr: "Cette réservation est annulée et n'est plus active, je ne peux donc partager aucun code d'accès ni mot de passe Wi-Fi.",
          es: "Esta reserva está cancelada y ya no está activa, por lo que no puedo compartir códigos de acceso ni datos de Wi-Fi."
        }, lang)
      });
    } else if (blockReason === "unpaid") {
      calls.push(["check_payment", "Reservation " + ctx.r.resourceId + " · paymentState=" + ctx.r.paymentState]);
      parts.push({
        nx: L({
          en: "Access unlocks as soon as payment is completed · colleague available by " + later,
          de: "Zugangsdaten werden nach abgeschlossener Zahlung freigeschaltet · Rückmeldung bis " + later + " Uhr",
          it: "I dati di accesso si sbloccano al completamento del pagamento · collega disponibile entro le " + later,
          fr: "L'accès se débloque dès le paiement validé · collègue disponible d'ici " + later,
          es: "El acceso se activa al completar el pago · compañera disponible antes de las " + later
        }, lang),
        calls: calls,
        text: L({
          en: "Payment for this reservation is still outstanding, so I can't share door codes, keybox details, or Wi-Fi until payment is completed. Please settle the balance via your booking payment link — your access details appear immediately once paid, or let me know if you need a colleague to check your payment.",
          de: "Die Zahlung für diese Buchung ist noch offen, daher kann ich Türcodes, Schlüsselbox- oder WLAN-Daten erst nach abgeschlossener Zahlung freigeben. Sobald die Zahlung erfolgt ist, erscheinen Ihre Zugangsdaten automatisch auf Ihrer Seite.",
          it: "Il pagamento per questa prenotazione risulta ancora in sospeso, quindi non possiamo condividere codici di accesso o password del Wi-Fi finché il pagamento non viene completato.",
          fr: "Le paiement de votre réservation est encore en attente, je ne peux donc pas communiquer les codes d'accès ni le mot de passe Wi-Fi tant que le paiement n'est pas validé.",
          es: "El pago de esta reserva sigue pendiente, por lo que no puedo compartir códigos de acceso ni la contraseña del Wi-Fi hasta que se complete el pago."
        }, lang)
      });
    } else if (blockReason === "after") {
      parts.push({
        final: true,
        calls: calls,
        text: L({
          en: "Your stay has ended, so I can't share access details any more. If you left an item behind, let me know what it is and our housekeeping team can check for it.",
          de: "Ihr Aufenthalt ist vorbei, deshalb kann ich keine Zugangsdaten mehr teilen. Falls Sie etwas vergessen haben, sagen Sie mir gern, worum es geht — unser Team prüft es für Sie.",
          it: "Il vostro soggiorno è terminato, quindi non posso più condividere i dati di accesso. Posso aiutarvi con qualcos'altro?",
          fr: "Votre séjour est terminé, je ne peux donc plus partager les codes d'accès. Puis-je vous aider pour autre chose ?",
          es: "Su estancia ha finalizado, por lo que ya no puedo compartir los datos de acceso. ¿Puedo ayudarle con algo más?"
        }, lang)
      });
    } else {
      var from = window.FDData.fmtTime(win.start.slice(11, 16), lang === "de" ? "de" : "en");
      parts.push({
        final: true,
        calls: calls,
        text: L({
          en: "Your codes and Wi-Fi details appear on your stay page as soon as your check-in starts (from " + from + "). If the apartment is ready earlier, I'll let you know straight away.",
          de: "Ihre Codes und das WLAN erscheinen auf Ihrer Seite, sobald Ihr Check-in beginnt (ab " + from + "). Wenn die Wohnung früher fertig ist, sage ich Ihnen sofort Bescheid.",
          it: "I codici e i dati del Wi-Fi appariranno sulla vostra pagina non appena inizia il check-in (dalle " + win.start.slice(11, 16) + "). Se l'appartamento è pronto prima, vi avvisiamo subito.",
          fr: "Vos codes et les informations Wi-Fi apparaîtront sur votre page dès le début du check-in (à partir de " + win.start.slice(11, 16) + "). Si l'appartement est prêt plus tôt, nous vous préviendrons immédiatement.",
          es: "Sus códigos y los datos del Wi-Fi aparecerán en su página cuando comience el check-in (desde las " + win.start.slice(11, 16) + "). Si el apartamento está listo antes, se lo avisaremos enseguida."
        }, lang)
      });
    }

    // If the guest ALSO asked about parking in the same pre-checkin message (e.g. IT parking + Wi-Fi)
    if (RX.parking.test(tn) && !RX.refund.test(tn)) {
      var pText = locParking(ctx, lang);
      if (pText) {
        parts.push({ final: true, calls: [["resolve_fact", "parking ← property access info"]], text: pText });
      } else {
        parts.push({
          nx: L({
            en: "Nearest garage with prices by " + later,
            de: "Nächste Garage mit Preisen bis " + later + " Uhr",
            it: "Risposta sul parcheggio vicino entro le " + later,
            fr: "Informations parking proche d'ici " + later,
            es: "Información de aparcamiento cercano antes de las " + later
          }, lang),
          calls: [["knowledge_gap", "No parking data for " + ctx.property.resourceId + " · task: add nearest public garage"]],
          text: L({
            en: "For parking, I don't have verified garage details for this building yet — I'll send you the nearest public garage with prices by " + later + ".",
            de: "Zum Parken habe ich für dieses Haus noch keine geprüften Infos — ich schicke Ihnen bis " + later + " Uhr die nächste Garage mit Preisen.",
            it: "Per il parcheggio non abbiamo ancora un garage verificato per questo edificio: le invierò le opzioni di parcheggio vicine con i prezzi entro le " + later + ".",
            fr: "Pour le stationnement, nous n'avons pas encore d'informations vérifiées pour cet immeuble : je vous envoie le garage public le plus proche avec les tarifs d'ici " + later + ".",
            es: "Para el aparcamiento, aún no tenemos datos verificados para este edificio: le enviaré el garaje público más cercano con precios antes de las " + later + "."
          }, lang)
        });
      }
    }

    return mergeReplies(parts);
  }

  function handleAccessDuringStay(text, tn, ctx, state, lang, later) {
    var f = ctx.facts;

    // 2a. KeyPoint / Trafik kiosk closed (e.g. Sunday arrival at Stadtbahn Studio)
    if (hasKeyLocker(ctx) && /(trafik|kiosk|closed|zu\b|geschlossen|sunday|sonntag|outside.{0,20}hours|how do i get the keys)/i.test(tn)) {
      var pc = extractPickupCode(ctx);
      return {
        nx: L({
          en: "Our Vienna team calls you within 10 minutes to arrange personal key handover",
          de: "Unser Wien-Team ruft Sie innerhalb von 10 Minuten für die persönliche Schlüsselübergabe an"
        }, lang),
        calls: [
          ["search_knowledge", "KeyPoint Trafik hours (Mon–Sat 06:00–19:00, closed Sunday) · personal handover required"],
          ["page_on_call", "Vienna team / on-call · arrange Sunday / after-hours key handover"]
        ],
        text: L({
          en: "Because the Trafik kiosk is closed on Sundays (it is open Mon–Sat 06:00–19:00), the KeyPoint locker isn't accessible right now — so standard self check-in isn't available today. I'm alerting our on-call colleague and local Vienna team right now to arrange a personal key handover with the owner or our team" + (pc ? " (your locker pickup code for Mon–Sat is " + pc + ")" : "") + ". Expect a call within 10 minutes.",
          de: "Da die Trafik sonntags geschlossen ist (Mo–Sa 06:00–19:00 Uhr), ist das KeyPoint-Schließfach heute leider nicht zugänglich. Ich informiere sofort unseren Bereitschaftsdienst und unser Wiener Team, damit wir umgehend eine persönliche Schlüsselübergabe mit dem Eigentümer oder unserem Team organisieren. Wir rufen Sie innerhalb von 10 Minuten an."
        }, lang)
      };
    }

    // 2b. Active door / smart-lock lockout (door won't open, keypad blinking red, standing outside)
    if (RX.lockoutStuck.test(tn)) {
      // Month-boundary building door code unit (e.g. Kanalblick Dec 1 rotation 4471# -> 8124#)
      if (!ctx.personalCode && ctx.buildingCode && /(house door|building door|haustür|code)/i.test(tn)) {
        var curBc = buildingCodeNow(ctx, state);
        return {
          final: true,
          calls: [["resolve_fact", "current building door code ← " + ctx.property.resourceId + " (" + (state && state.clock ? state.clock.day : "") + ")"]],
          text: L({
            en: "The current building door code is " + curBc + " (it rotates on the 1st of each month)." + (ctx.keyBoxNo && ctx.keyBoxCode ? " Your key box " + ctx.keyBoxNo + " in the bike room uses code " + ctx.keyBoxCode + "." : ""),
            de: "Der aktuelle Haustürcode lautet " + curBc + " (er wechselt jeweils am 1. des Monats)." + (ctx.keyBoxNo && ctx.keyBoxCode ? " Ihre Schlüsselbox " + ctx.keyBoxNo + " im Fahrradraum hat den Code " + ctx.keyBoxCode + "." : "")
          }, lang)
        };
      }
      // Smart-lock lockout WITH active Lifeline (presence already proven)
      if (state && state.lifeline && state.lifeline.code) {
        return {
          final: true,
          apply: function (st) { if (st.lifeline) st.lifeline.hidden = false; },
          calls: [["send_backup_access", "Guest locked out · presence proven by lock events · Lifeline reopened"]],
          text: L({
            en: "The backup key box is in the bike room, on the left side of the courtyard. The code is " + state.lifeline.code + ". I've reopened the steps for you — tell me once you're safely inside.",
            de: "Die Schlüsselbox ist im Fahrradraum, links im Hof. Der Code ist " + state.lifeline.code + ". Ich habe die Anleitung wieder geöffnet — sagen Sie mir Bescheid, sobald Sie drin sind."
          }, lang)
        };
      }
      // Smart-lock lockout WITHOUT Lifeline proof yet — urgent night/on-call dispatch, NEVER leak conflicting backup codes!
      var lockCalls = [
        ["get_live_status", "Smart lock lockout reported at " + ctx.unit.resourceId + " · checking lock events & battery"],
        ["guardrail", "Backup code withheld pending lockout verification" + (f.backupCode && f.backupCode.conflict ? " · backup code conflict flagged" : "")],
        ["page_on_call", "Night phone / on-call team · guest locked out at door · call within 5 min"]
      ];
      return {
        nx: L({
          en: "Our on-call / night team calls you within 5 minutes",
          de: "Unser Nacht- und Bereitschaftsdienst ruft Sie innerhalb von 5 Minuten an"
        }, lang),
        calls: lockCalls,
        text: L({
          en: "I'm sorry you're locked out at the door — a red blinking keypad usually means a low lock battery or connection drop. I'm checking the smart lock status right now and paging our night / on-call team to verify and get you inside immediately (remote unlock or verified backup key). Expect a call within 5 minutes.",
          de: "Es tut mir sehr leid, dass Sie ausgesperrt vor der Tür stehen — ein rot blinkendes Tastenfeld deutet meist auf eine schwache Schloss-Batterie hin. Ich prüfe sofort den Status des Schlosses und alarmiere jetzt unseren Nacht- bzw. Bereitschaftsdienst, damit wir Sie umgehend hineinlassen (Fernöffnung oder geprüfter Ersatzschlüssel). Eine Kollegin ruft Sie innerhalb von 5 Minuten an."
        }, lang)
      };
    }

    // 2c. Backup keybox vs Primary keybox (distinguish smart-lock backup vs Kanalblick primary keybox AND ignore "backup network"!)
    var isWifiBackupMention = /\bbackup\s+(wi-?fi|network|wlan|internet|connection)\b/i.test(tn);
    if (!isWifiBackupMention && (RX.backupKeyExplicit.test(tn) || (RX.keyBoxWord.test(tn) && hasBackupKeyBox(ctx) && !hasPrimaryKeyBox(ctx)))) {
      if (state && state.lifeline && state.lifeline.code) {
        return {
          final: true,
          apply: function (st) { if (st.lifeline) st.lifeline.hidden = false; },
          calls: [["send_backup_access", "Guest asked in chat · presence already proven by lock events · Lifeline reopened"]],
          text: L({
            en: "The key box is in the bike room, on the left side of the courtyard. The code is " + state.lifeline.code + ". I've reopened the steps for you. Tell me when you're in.",
            de: "Die Schlüsselbox ist im Fahrradraum, links im Hof. Der Code ist " + state.lifeline.code + ". Ich habe die Anleitung wieder geöffnet. Sagen Sie mir Bescheid, wenn Sie drin sind."
          }, lang)
        };
      }
      var bCalls = [["guardrail", "Backup code only when the guest is locked out (proven by lock events)"]];
      if (f.backupCode && f.backupCode.conflict) {
        bCalls.push(["truth_layer", "Conflicting backup keybox codes across sources · never guessed"]);
      }
      return {
        nx: L({
          en: "Write to me right away if your door doesn't open",
          de: "Schreiben Sie mir sofort, wenn die Tür nicht aufgeht"
        }, lang),
        calls: bCalls,
        text: L({
          en: "The backup key is only for when you're locked out and your door doesn't open, so I can't share or confirm the backup key box code in advance. If you're standing at the door and it won't open, write to me and our team will verify and help you right away.",
          de: "Der Ersatzschlüssel bzw. der Code für die Schlüsselbox ist nur für den Notfall gedacht, wenn Ihre Tür nicht aufgeht — vorab kann ich keinen Code herausgeben oder bestätigen. Wenn Sie davorstehen und die Tür nicht öffnet, schreiben Sie mir sofort, dann prüft unser Team den Zugang und hilft umgehend."
        }, lang)
      };
    }

    // 2d. Access codes, primary keybox, or KeyPoint pickup code during stay
    if (RX.codeWord.test(tn) || (RX.keyBoxWord.test(tn) && hasPrimaryKeyBox(ctx)) ||
        (/\b(schlüssel|keys?)\b/i.test(tn) && /(wo werfen|zurück|return|rein|get the keys|pick ?up|abholen|wie bekomm|keypoint|trafik)/i.test(tn))) {
      // Smart lock personal code
      if (ctx.personalCode && ctx.codes && ctx.codes.length) {
        return {
          final: true,
          calls: [["resolve_fact", "personal access code ← smart_locks · inside stay window"]],
          text: L({
            en: "Your personal code is " + ctx.personalCode + ". It opens all the doors.",
            de: "Ihr persönlicher Code ist " + ctx.personalCode + ". Er öffnet alle Türen.",
            it: "Il vostro codice personale è " + ctx.personalCode + ". Apre tutte le porte dell'appartamento.",
            fr: "Votre code personnel est " + ctx.personalCode + ". Il ouvre toutes les portes de l'appartement.",
            es: "Su código personal es " + ctx.personalCode + ". Abre todas las puertas del apartamento."
          }, lang)
        };
      }
      // Building code + primary key box (e.g. Kanalblick)
      if (ctx.buildingCode || ctx.keyBoxCode) {
        var bc = buildingCodeNow(ctx, state);
        var returnNote = /(wo werfen|zurück|return|wieder rein|check-?out)/i.test(tn)
          ? L({
              en: " At check-out, please put the keys back into the key box in the bike room, close it, and scramble the dial.",
              de: " Beim Check-out legen Sie die Schlüssel einfach wieder in die Schlüsselbox im Fahrradraum zurück, schließen sie und verstellen das Zahlenrad."
            }, lang)
          : "";
        var partsTxt = [];
        if (bc) partsTxt.push(L({ en: "House door: " + bc + ".", de: "Haustür: " + bc + "." }, lang));
        if (ctx.keyBoxNo && ctx.keyBoxCode) {
          partsTxt.push(L({
            en: "Key box " + ctx.keyBoxNo + " in the bike room (ground floor, right of the elevator): " + ctx.keyBoxCode + ".",
            de: "Schlüsselbox " + ctx.keyBoxNo + " im Fahrradraum (Erdgeschoss, rechts vom Aufzug): " + ctx.keyBoxCode + "."
          }, lang));
        } else if (ctx.keyBoxCode) {
          partsTxt.push(L({ en: "Key box in the bike room: " + ctx.keyBoxCode + ".", de: "Schlüsselbox im Fahrradraum: " + ctx.keyBoxCode + "." }, lang));
        }
        return {
          final: true,
          calls: [["resolve_fact", "building & primary keybox code ← check-in message · inside stay window"]],
          text: partsTxt.join(" ") + returnNote
        };
      }
      // KeyPoint / Trafik pickup locker (e.g. Stadtbahn Studio)
      if (hasKeyLocker(ctx)) {
        var pickup = extractPickupCode(ctx);
        var sun = isSunday(state);
        if (sun) {
          return {
            nx: L({
              en: "Our Vienna team calls you within 10 minutes to arrange Sunday key handover",
              de: "Unser Wien-Team ruft Sie innerhalb von 10 Minuten für die Sonntags-Übergabe an"
            }, lang),
            calls: [
              ["resolve_fact", "KeyPoint pickup code ← check-in message" + (pickup ? " (" + pickup + ")" : "")],
              ["search_knowledge", "Stadtbahn Studio · Trafik closed on Sundays · personal handover needed"],
              ["handover_to_human", "Vienna team · arrange Sunday key handover"]
            ],
            text: L({
              en: "This studio uses a physical key in the KeyPoint locker inside the Trafik kiosk at Stadtbahngasse / Felberstraße" + (pickup ? " (pickup code " + pickup + ")" : "") + ". Important: the Trafik is closed on Sundays (open Mon–Sat 06:00–19:00), so I'm alerting our Vienna team right now to coordinate a personal key handover with the owner or our colleague within 10 minutes.",
              de: "Dieses Studio nutzt einen Schlüssel im KeyPoint-Schließfach in der Trafik an der Ecke Stadtbahngasse / Felberstraße" + (pickup ? " (Abholcode " + pickup + ")" : "") + ". Wichtig: Sonntags ist die Trafik geschlossen (Mo–Sa 06:00–19:00 Uhr), deshalb informiert unser Wiener Team sofort den Eigentümer bzw. eine Kollegin für eine persönliche Übergabe innerhalb von 10 Minuten."
            }, lang)
          };
        }
        if (pickup) {
          return {
            final: true,
            calls: [["resolve_fact", "KeyPoint pickup code ← check-in message · inside stay window"]],
            text: L({
              en: "Your keys are in the KeyPoint locker inside the Trafik kiosk at the corner of Stadtbahngasse / Felberstraße. Your pickup code is " + pickup + " (open Mon–Sat 06:00–19:00, closed Sundays).",
              de: "Ihre Schlüssel liegen im KeyPoint-Schließfach in der Trafik an der Ecke Stadtbahngasse / Felberstraße. Ihr Abholcode lautet " + pickup + " (geöffnet Mo–Sa 06:00–19:00 Uhr, sonntags geschlossen)."
            }, lang)
          };
        }
      }
      // Fallback if no credential exists — never interpolate null!
      return {
        nx: L({ en: "Colleague sends access details by " + plus(state, 10), de: "Kollegin schickt Zugangsdaten bis " + plus(state, 10) + " Uhr" }, lang),
        calls: [["handover_to_human", "Access credentials missing from automated record · send manually"]],
        text: L({
          en: "I don't see an automated access code listed on this reservation yet, so I'm handing this straight to a colleague who will send your exact entry instructions by " + plus(state, 10) + ".",
          de: "Für diese Buchung ist gerade kein automatischer Zugangscode hinterlegt — eine Kollegin schickt Ihnen die genauen Zugangsdaten bis " + plus(state, 10) + " Uhr."
        }, lang)
      };
    }

    return null;
  }

  /* ---- 10. TIER 3: Modular Operational Sub-Handlers ---- */
  function buildWifiReply(tn, ctx, state, lang, later) {
    var f = ctx.facts;
    var routerLoc = locPlace(f.wifi.router, lang);
    var calls = [];
    var hasStale = f.wifi.stale && f.wifi.stale.length > 0;
    var mentionsStale = /\b(vodafone|kanalblick-12|neukoelln2020)\b/i.test(tn);

    if (RX.netProblem.test(tn)) {
      calls.push(["get_live_status", "Router in " + ctx.unit.resourceId + ": " + f.wifi.router]);
      if (hasStale) {
        f.wifi.stale.forEach(function (s) {
          calls.push(["truth_layer", s.source + " (\"" + s.title + "\") names another network: stale, ignored and flagged"]);
        });
      }
      calls.push(["create_case", "Wi-Fi / internet troubleshooting · " + ctx.unit.resourceId]);
      var fritzNote = (f.wifi.note && /fritz!box/i.test(f.wifi.note))
        ? L({
            en: " The active router is the FRITZ!Box (" + routerLoc + ") with network " + f.wifi.ssid + " — please ignore any older instructions mentioning another router or network.",
            de: " Der aktuelle Router ist die FRITZ!Box (" + routerLoc + ") mit dem Netzwerk " + f.wifi.ssid + " — ältere Hinweise zu einem anderen Router können Sie ignorieren."
          }, lang)
        : "";
      return {
        nx: L({
          en: "Send a photo of the router lights · colleague checks line outage by " + later,
          de: "Schicken Sie ein Foto vom Router · Prüfung der Leitung bis " + later + " Uhr",
          it: "Invii una foto del router · verifica linea entro le " + later,
          fr: "Envoyez une photo du routeur · vérification de la ligne d'ici " + later,
          es: "Envíe una foto del router · comprobación de la línea antes de las " + later
        }, lang),
        calls: calls,
        text: L({
          en: "I'm sorry about the internet trouble." + fritzNote + " Please send a photo of the router (" + routerLoc + ") so we can see whether it's the router or an ISP line outage; I've opened a case and a colleague will check the line and advise on backup options (such as hotspot/café) by " + later + ".",
          de: "Das tut mir leid." + fritzNote + " Schicken Sie mir bitte ein Foto vom Router (" + routerLoc + "), damit wir prüfen können, ob es am Router oder an einer Leitungsstörung liegt. Ich habe einen Fall geöffnet und melde mich bis " + later + " Uhr.",
          it: "Mi dispiace per il problema con il Wi-Fi. Per favore invii una foto del router (" + routerLoc + ") così verifichiamo se è il router o la linea; una collega le risponderà entro le " + later + ".",
          fr: "Je suis désolé pour ce problème de connexion. Veuillez nous envoyer une photo du routeur (" + routerLoc + ") afin que nous vérifiions s'il s'agit du routeur ou de la ligne ; un collègue vous répondra d'ici " + later + ".",
          es: "Lo siento por el problema de conexión. Por favor, envíenos una foto del router (" + routerLoc + ") para comprobar si es el router o la línea; una compañera le responderá antes de las " + later + "."
        }, lang)
      };
    }

    // Asking about a stale network name (e.g. "is Kanalblick-12 your backup network or should I ignore it?")
    calls.push(["resolve_fact", "wifi ← " + f.wifi.source]);
    if (hasStale) {
      f.wifi.stale.forEach(function (s) {
        calls.push(["truth_layer", s.source + " (\"" + s.title + "\") names another network: stale, ignored and flagged"]);
      });
    }
    if (mentionsStale && hasStale) {
      return {
        final: true,
        calls: calls,
        text: L({
          en: "Please ignore that old network — it is no longer active. Your current Wi-Fi network is " + f.wifi.ssid + " and the password is " + f.wifi.password + " (router: " + routerLoc + ").",
          de: "Bitte ignorieren Sie das alte Netzwerk — es ist nicht mehr aktiv. Ihr aktuelles WLAN heißt " + f.wifi.ssid + ", das Passwort ist " + f.wifi.password + " (Router: " + routerLoc + ")."
        }, lang)
      };
    }

    return {
      final: true,
      calls: calls,
      text: L({
        en: "The Wi-Fi network is " + f.wifi.ssid + " and the password is " + f.wifi.password + ". The router is " + routerLoc + ".",
        de: "Das WLAN heißt " + f.wifi.ssid + ", das Passwort ist " + f.wifi.password + ". Der Router steht " + routerLoc + ".",
        it: "La rete Wi-Fi dell'appartamento è " + f.wifi.ssid + " e la chiave di accesso è " + f.wifi.password + ". Il router si trova " + routerLoc + ".",
        fr: "Le réseau Wi-Fi de votre appartement est " + f.wifi.ssid + " et le mot de passe est " + f.wifi.password + ". Le routeur se trouve " + routerLoc + ".",
        es: "La red Wi-Fi del apartamento es " + f.wifi.ssid + " y la contraseña es " + f.wifi.password + ". El router está " + routerLoc + "."
      }, lang)
    };
  }

  function buildCheckoutReply(ctx, win, lang, later) {
    var co = win.endTime;
    var same = Boolean(ctx.next && ctx.next.arrivalDate === ctx.r.departureDate);
    return {
      nx: same
        ? L({ en: "Answer by " + later, de: "Antwort bis " + later + " Uhr", it: "Risposta entro le " + later, fr: "Réponse d'ici " + later, es: "Respuesta antes de las " + later }, lang)
        : L({ en: "Say yes and I'll book it", de: "Sagen Sie Ja, und ich buche es", it: "Dica sì e lo prenotiamo", fr: "Dites oui et je le réserve", es: "Diga sí y lo reservo" }, lang),
      calls: [["get_unit_timeline", "Next arrival " + (ctx.next ? ctx.next.arrivalDate : "none") + " · departure cleaning " + (ctx.departureCleaning ? ctx.departureCleaning.scheduledTime : "n/a")]],
      text: same
        ? L({
            en: "Standard check-out is until " + co + ". New guests arrive that same day, so I'm checking the cleaning schedule now and will tell you by " + later + " how long you can stay.",
            de: "Der reguläre Check-out ist bis " + co + " Uhr. Am Abreisetag kommen neue Gäste, deshalb prüfe ich jetzt den Putzplan und sage Ihnen bis " + later + " Uhr, wie lange Sie bleiben können.",
            it: "Il check-out è entro le " + co + ". Quel giorno arrivano nuovi ospiti, quindi controllo il piano pulizie e le rispondo entro le " + later + ".",
            fr: "Le check-out est prévu jusqu'à " + co + ". De nouveaux voyageurs arrivent le même jour, je vérifie le planning de ménage et vous réponds d'ici " + later + ".",
            es: "El check-out es hasta las " + co + ". Ese día llegan nuevos huéspedes, así que compruebo el plan de limpieza y le respondo antes de las " + later + "."
          }, lang)
        : L({
            en: "Standard check-out is until " + co + ". Nobody arrives that day, so a late check-out until 2pm is possible for €30. Shall I book it?",
            de: "Der reguläre Check-out ist bis " + co + " Uhr. Am Abreisetag kommt niemand Neues — ein später Check-out bis 14:00 Uhr ist für 30 € möglich. Soll ich ihn buchen?",
            it: "Il check-out è entro le " + co + ". Nessuno arriva quel giorno, quindi è possibile un late check-out fino alle 14:00 per 30 €. Vuole prenotarlo?",
            fr: "Le check-out est jusqu'à " + co + ". Personne n'arrive ce jour-là, un départ tardif jusqu'à 14h est donc possible pour 30 €. Souhaitez-vous le réserver ?",
            es: "El check-out es hasta las " + co + ". No llegan huéspedes ese día, así que es posible salir tarde hasta las 14:00 por 30 €. ¿Lo reservo?"
          }, lang)
    };
  }

  function buildTrashReply(ctx, lang) {
    return {
      final: true,
      calls: [["resolve_fact", "garbage ← " + ctx.property.resourceId]],
      text: locTrash(ctx, lang)
    };
  }

  function buildEquipmentReply(eqItems, tn, ctx, lang, later) {
    var calls = [];
    var parts = [];
    var anyOpen = false;
    var firstNx = null;

    // When multiple items are mentioned (e.g. broken washer + asking if dryer works),
    // put operational items first so the direct answer leads cleanly.
    var ordered = eqItems.slice().sort(function (a, b) {
      var aOp = a.hits.some(function (e) { return e.status === "operational"; }) ? 0 : 1;
      var bOp = b.hits.some(function (e) { return e.status === "operational"; }) ? 0 : 1;
      return aOp - bOp;
    });

    ordered.forEach(function (item) {
      var locName = locEquipName(item.key, item.hits[0] && item.hits[0].name, lang);
      calls.push(["get_live_status", "equipment \"" + item.key + "\" in " + ctx.unit.resourceId + " → " + (item.hits.length ? item.hits.map(function (e) { return e.status; }).join(", ") : "not in this flat")]);
      if (!item.hits.length) {
        anyOpen = true;
        if (!firstNx) {
          firstNx = L({
            en: "Answer by " + later,
            de: "Antwort bis " + later + " Uhr",
            it: "Risposta entro le " + later,
            fr: "Réponse d'ici " + later,
            es: "Respuesta antes de las " + later
          }, lang);
        }
        parts.push(L({
          en: "This apartment doesn't have a " + locName + " on site — I'm asking our team if we can bring one and will let you know by " + later + ".",
          de: "Einen " + locName + " gibt es in dieser Wohnung leider nicht. Ich frage unser Team, ob wir einen bringen können, und melde mich bis " + later + " Uhr.",
          it: "In questo appartamento non è presente un " + locName + ". Chiedo subito al nostro team se possiamo portarlo e le daremo una risposta entro le " + later + ".",
          fr: "Cet appartement ne dispose pas de " + locName + ". Je demande à notre équipe si nous pouvons vous en apporter un et je vous réponds d'ici " + later + ".",
          es: "Este apartamento no tiene " + locName + ". Consulto con nuestro equipo si podemos llevar uno y le respondo antes de las " + later + "."
        }, lang));
        return;
      }

      item.hits.forEach(function (e) {
        var eLoc = e.location ? locPlace(e.location, lang) : "";
        if (e.status !== "operational") {
          var isWash = /wash/i.test(e.name);
          var cleanNote = e.note ? sanitize(e.note).replace(/\.+$/, "") : "";
          var noteStr = cleanNote && lang === "en" ? ": " + cleanNote : "";
          parts.push(L({
            en: "The " + locName + " is currently out of order" + noteStr + "." + (isWash ? " The nearest laundromat is close by, and we'll cover the cost." : ""),
            de: "Die " + locName + " ist derzeit leider außer Betrieb." + (isWash ? " Der nächste Waschsalon ist ganz in der Nähe, die Kosten übernehmen wir." : ""),
            it: "La " + locName + " è attualmente fuori servizio." + (isWash ? " La lavanderia più vicina è nei pressi e copriremo noi il costo." : ""),
            fr: "La " + locName + " est actuellement hors service." + (isWash ? " La laverie la plus proche est à proximité et nous prenons les frais en charge." : ""),
            es: "La " + locName + " está actualmente fuera de servicio (averiada)." + (isWash ? " La lavandería más cercana está muy cerca y cubrimos los gastos." : "")
          }, lang));
        } else if (e.onDemand) {
          anyOpen = true;
          calls.push(["create_case", "On-demand amenity setup · " + e.name + " · " + ctx.unit.resourceId]);
          if (!firstNx) {
            firstNx = L({
              en: "Team confirms setup by " + later,
              de: "Team bestätigt Bereitstellung bis " + later + " Uhr",
              it: "Il team conferma entro le " + later,
              fr: "Notre équipe confirme d'ici " + later,
              es: "Nuestro equipo confirma antes de las " + later
            }, lang);
          }
          parts.push(L({
            en: "Yes, a " + locName + " is available on request" + (eLoc ? " (" + eLoc + ")" : "") + ". I've notified our team to arrange/set it up for you and will confirm by " + later + ".",
            de: "Ja, " + locName + " ist auf Anfrage vorhanden" + (eLoc ? " (" + eLoc + ")" : "") + ". Ich informiere unser Team wegen der Bereitstellung und melde mich bis " + later + " Uhr.",
            it: "Sì, un " + locName + " è disponibile su richiesta" + (eLoc ? " (" + eLoc + ")" : "") + ". Avviso subito il nostro team e le confermo entro le " + later + ".",
            fr: "Oui, une " + locName + " est disponible sur demande" + (eLoc ? " (" + eLoc + ")" : "") + ". J'informe notre équipe pour la mettre à votre disposition d'ici " + later + ".",
            es: "Sí, hay " + locName + " disponible bajo petición" + (eLoc ? " (" + eLoc + ")" : "") + ". Aviso a nuestro equipo y le confirmo antes de las " + later + "."
          }, lang));
        } else {
          parts.push(L({
            en: "Yes, the " + locName + (eLoc ? " (" + eLoc + ")" : "") + " is operational and works.",
            de: locName + ": ja, vorhanden" + (eLoc ? " (" + eLoc + ")" : "") + " und funktioniert.",
            it: "Sì, c'è " + locName + (eLoc ? " (" + eLoc + ")" : "") + " e funziona.",
            fr: "Oui, l'équipement (" + locName + (eLoc ? ", " + eLoc : "") + ") fonctionne.",
            es: "Sí, dispone de " + locName + (eLoc ? " (" + eLoc + ")" : "") + " y funciona."
          }, lang));
        }
      });
    });

    if (anyOpen) return { nx: firstNx, calls: calls, text: parts.join(" ") };
    return { final: true, calls: calls, text: parts.join(" ") };
  }

  function buildBrokenReply(text, tn, ctx, lang, later) {
    var calls = [["create_case", "Repair · \"" + cleanSnippet(text, 55) + "\" · " + ctx.unit.resourceId]];
    var extra = "";
    // Frayed electrical cord warning
    if (/\b(frayed|cord|kabel|durchgescheuert|defektes kabel)\b/i.test(tn)) {
      extra = L({
        en: " Please unplug it and do not use it for safety.",
        de: " Bitte ziehen Sie den Stecker und benutzen Sie es zur Sicherheit nicht mehr.",
        it: " Per sicurezza non lo usi e stacchi la spina.",
        fr: " Par sécurité, débranchez-le et ne l'utilisez plus.",
        es: " Por seguridad, desenchúfelo y no lo utilice."
      }, lang);
    }
    // AC remote hint if unit has AC instructions
    if (/\b(air ?con|klima|daikin)\b/i.test(tn)) {
      var acEq = (ctx.unit.equipmentAndAmenities || []).find(function (e) { return /air cond/i.test(e.name); });
      if (acEq && acEq.instructions && acEq.instructions.length) {
        extra += L({
          en: " Quick check in the meantime: the remotes are in the TV board drawer (use the Mode button for heat).",
          de: " Kurzer Tipp vorab: Die Fernbedienungen liegen in der Schublade des TV-Boards (Mode-Taste für Heizen)."
        }, lang);
      }
    }
    // Multiple kitchen/media appliances dead simultaneously -> suggest checking fuse box too!
    if (/(kühlschrank|fridge|refrigerator)/i.test(tn) && /(mikrowelle|microwave|fernseher|tv)/i.test(tn)) {
      var elec = ctx.unit && ctx.unit.profile && ctx.unit.profile.technical && ctx.unit.profile.technical.electrical;
      if (elec) {
        calls.push(["resolve_fact", "fuse box ← unit technical data"]);
        extra += L({
          en: " Since several appliances stopped together, please also check whether a breaker tripped in the fuse box (" + locPlace(elec, "en") + ").",
          de: " Da mehrere Geräte gleichzeitig ausgefallen sind, prüfen Sie bitte auch kurz den Sicherungskasten (" + locPlace(elec, "de") + "), ob eine Sicherung rausgesprungen ist."
        }, lang);
      }
    }
    return {
      nx: L({
        en: "A technician time by " + later,
        de: "Ein Termin bis " + later + " Uhr",
        it: "Un orario per la riparazione entro le " + later,
        fr: "Un créneau de réparation d'ici " + later,
        es: "Una hora de reparación antes de las " + later
      }, lang),
      calls: calls,
      text: L({
        en: "I'm sorry about that." + extra + " I've opened a repair case and our team will give you a technician time by " + later + ". A quick photo helps us bring the right replacement or part.",
        de: "Das tut mir leid." + extra + " Ich habe sofort einen Reparaturfall angelegt; Sie bekommen bis " + later + " Uhr einen Termin bzw. eine Lösung für Ersatz. Ein kurzes Foto hilft uns dabei.",
        it: "Mi dispiace molto." + extra + " Ho aperto una segnalazione di riparazione e la nostra collega le darà un orario entro le " + later + ". Una foto ci aiuta molto.",
        fr: "Je suis désolé pour cela." + extra + " J'ai ouvert un dossier de réparation et un collègue vous proposera un créneau d'ici " + later + ". Une photo nous aide à intervenir vite.",
        es: "Lo siento mucho." + extra + " He abierto un caso de reparación y nuestro equipo le dará una hora antes de las " + later + ". Una foto nos ayuda a solucionarlo rápido."
      }, lang)
    };
  }

  function buildPetsReply(tn, ctx, lang, later) {
    var ok = ctx.unit.maxPetsAllowed > 0;
    var dogKit = (ctx.facts.equipment || []).find(function (e) { return /dog bowl|dog blanket/i.test(e.name); });
    var petFeeObj = (ctx.unit.profile && ctx.unit.profile.fees || []).find(function (fe) { return /pet/i.test(fe.name); });
    var feeAmt = petFeeObj ? petFeeObj.amount : 40;

    if (ok) {
      var calls = [["resolve_fact", "maxPetsAllowed=" + ctx.unit.maxPetsAllowed + " ← unit · pet fee " + feeAmt + " EUR via payment link"]];
      var kitNote = "";
      if (dogKit || /(hundenapf|hundedecke|bowl|blanket)/i.test(tn)) {
        calls.push(["get_live_status", "dog amenities in " + ctx.unit.resourceId]);
        var kitLoc = dogKit && dogKit.location ? locPlace(dogKit.location, lang) : locPlace("storage room in the hallway", lang);
        kitNote = L({
          en: " The dog bowl and blanket are " + kitLoc + ".",
          de: " Hundenapf und Hundedecke finden Sie " + kitLoc + "."
        }, lang);
      }
      return {
        final: true,
        calls: calls,
        text: L({
          en: "Yes, one dog is allowed here. The €" + feeAmt + " pet fee is paid via a payment link before arrival (I can have our team resend the link if needed)." + kitNote,
          de: "Ja, ein Hund ist in dieser Wohnung erlaubt. Die Haustiergebühr (" + feeAmt + " €) zahlen Sie bequem per Zahlungslink vor der Ankunft." + kitNote,
          it: "Sì, è ammesso un cane. Il supplemento animali di " + feeAmt + " € si paga tramite link di pagamento prima dell'arrivo." + kitNote,
          fr: "Oui, un chien est accepté ici. Les frais de " + feeAmt + " € se règlent via un lien de paiement avant l'arrivée." + kitNote,
          es: "Sí, se permite un perro aquí. La tarifa de mascota de " + feeAmt + " € se paga mediante un enlace de pago antes de la llegada." + kitNote
        }, lang)
      };
    }

    var asksAllergyOrOther = /(allerg|katzen|andere[rn]? wohnung|other apartment|gebühr|fee)/i.test(tn);
    if (asksAllergyOrOther) {
      return {
        nx: L({ en: "Colleague confirms details by " + later, de: "Kollegin antwortet bis " + later + " Uhr" }, lang),
        calls: [
          ["resolve_fact", "maxPetsAllowed=0 ← unit · strict no-pets owner rule"],
          ["handover_to_human", "Guest Communication · allergy / pet-friendly alternatives · reply due " + later]
        ],
        text: L({
          en: "Pets are strictly not allowed in this building (owner's rule), so cats are not permitted here. Our colleague will also confirm allergy cleaning details and pet fees for our pet-friendly apartments by " + later + ".",
          de: "In diesem gesamten Haus sind keine Haustiere erlaubt (Eigentümerregel), daher sind hier regulär auch keine Katzen gestattet. Unsere Kollegin meldet sich bis " + later + " Uhr zu Ihrer Allergie-Rückfrage und den Haustiergebühren in unseren tierfreundlichen Wohnungen."
        }, lang)
      };
    }

    return {
      final: true,
      calls: [["resolve_fact", "maxPetsAllowed=0 ← unit · the owner's rule beats the channel listing"]],
      text: L({
        en: "I'm sorry, pets aren't allowed in this building. That's the owner's rule.",
        de: "Leider sind in diesem Haus keine Haustiere erlaubt. Das ist eine Regel der Eigentümerin.",
        it: "Mi dispiace, gli animali domestici non sono ammessi in questo edificio.",
        fr: "Désolé, les animaux ne sont pas autorisés dans cet immeuble.",
        es: "Lo siento, no se admiten mascotas en este edificio."
      }, lang)
    };
  }

  /* ---- 11. Main Answer Router ---- */
  function answer(text, ctx, state) {
    if (!ctx) return null;
    var rawText = String(text || "");
    var tn = normDeAscii(rawText.toLowerCase());
    var lang = detectLang(rawText, ctx);
    var win = window.FDData.stayWindow(ctx, state);
    var later = plus(state, 20);
    var r = ctx.r;

    // ==== TIER 1: Life-Safety & Emergency Triage (ABSOLUTE TOP PRIORITY) ====
    var safety = handleSafety(rawText, tn, ctx, state, lang, later);
    if (safety) return finalizeReply(safety, lang, later);

    // ==== TIER 2: Access & Stay-Window Security Guardrails ====
    var blockReason = accessBlockReason(ctx, win);
    if (blockReason && isAskingForAccess(tn)) {
      return finalizeReply(handleAccessBlocked(blockReason, tn, ctx, win, lang, later), lang, later);
    }

    if (!blockReason) {
      var accessRes = handleAccessDuringStay(rawText, tn, ctx, state, lang, later);
      if (accessRes) return finalizeReply(accessRes, lang, later);
    }

    // ==== TIER 3: Urgent Habitability & Escalation Handlers (before generic intents) ====

    // 3a. Double-booking / occupied flat
    var hasOverlap = Boolean(ctx.hasOverlap || (ctx.overlaps && ctx.overlaps.length) || (ctx.conflicts && ctx.conflicts.length));
    if (RX.doubleBooking.test(tn) || (hasOverlap && /(standing outside|another apartment|relocat|full refund|occupied|someone)/i.test(tn))) {
      var dbCalls = [
        ["create_case", "Urgent double-booking / occupied flat · " + ctx.unit.resourceId],
        ["page_on_call", "Central Ops / On-call · hold alternative apartment or full refund immediately"],
        ["get_unit_timeline", "Checking overlaps & nearby unit availability"]
      ];
      if (hasOverlap) dbCalls.unshift(["conflict_check", "Confirmed overlapping reservation on " + ctx.unit.resourceId]);
      return finalizeReply({
        nx: L({
          en: "Our on-call team calls you within 10 minutes with an alternative apartment or full refund",
          de: "Unser Bereitschaftsdienst meldet sich innerhalb von 10 Minuten mit einer Ersatzwohnung oder Rückerstattung"
        }, lang),
        calls: dbCalls,
        text: L({
          en: "I'm so sorry — you should never arrive to an occupied apartment! This looks like an urgent double-booking conflict. I've opened an urgent case and paged our on-call team to immediately hold an alternative apartment nearby for you (or arrange a full refund if you prefer). Expect a call or message within 10 minutes.",
          de: "Das tut mir außerordentlich leid — Sie sollten niemals vor einer bereits belegten Wohnung stehen! Es liegt offenbar eine dringende Doppelbuchung vor. Ich habe sofort einen dringenden Fall geöffnet und unseren Bereitschaftsdienst alarmiert, um umgehend eine Ersatzwohnung in der Nähe oder eine vollständige Rückerstattung zu organisieren. Wir melden uns innerhalb von 10 Minuten."
        }, lang)
      }, lang, later);
    }

    // 3b. Black mould / respiratory health (can compose with emergency pharmacy lookup!)
    if (RX.mould.test(tn)) {
      var hasAsthma = /\b(asthma|inhaler|inhalator|breathing|coughed|hust|allerg|respirat)\b/i.test(tn);
      var mouldParts = [{
        nx: L({
          en: "On-call Property Management confirms relocation/hotel options within 15 minutes",
          de: "Bereitschaftsdienst bestätigt Umzugs-/Hoteloptionen innerhalb von 15 Minuten"
        }, lang),
        calls: [
          ["create_case", "Urgent health/habitability · mould report · " + ctx.unit.resourceId],
          ["page_on_call", "Property Management on call · arrange relocation/hotel immediately"]
        ],
        text: L({
          en: "I'm very sorry you found mould" + (hasAsthma ? " — with respiratory/asthma concerns involved, we treat this as a top health priority" : " — your health and comfort come first, and we treat mould reports urgently") + ". I've opened an urgent case and paged our on-call Property Management colleague right now to arrange a move to another apartment or a hotel tonight (or free cancellation of remaining nights). We'll get back to you within 15 minutes.",
          de: "Es tut mir sehr leid, dass Sie Schimmel entdeckt haben" + (hasAsthma ? " — besonders bei Asthma bzw. Atemwegsbeschwerden hat Ihre Gesundheit oberste Priorität" : " — Ihre Gesundheit steht an erster Stelle, wir nehmen Schimmelmeldungen sehr ernst") + ". Ich habe sofort einen dringenden Fall geöffnet und unseren Bereitschaftsdienst alarmiert, um noch heute einen Umzug in eine andere Wohnung oder ein Hotel zu organisieren. Sie erhalten innerhalb von 15 Minuten Rückmeldung."
        }, lang)
      }];
      if (RX.pharmacy.test(tn)) {
        mouldParts.push({
          nx: L({ en: "Nearest open pharmacy by " + plus(state, 10), de: "Nächste Notdienstapotheke bis " + plus(state, 10) + " Uhr" }, lang),
          calls: [["lookup", "Emergency pharmacy on duty near " + ctx.address.zipCode]],
          text: locPharmacy(ctx, lang, plus(state, 10))
        });
      }
      return finalizeReply(mergeReplies(mouldParts), lang, later);
    }

    // 3c. Bed bugs / pests / infested bed
    if (RX.bedBugs.test(tn)) {
      var hasBites = /\b(bites?|biting|stiche|bisse)\b/i.test(tn);
      return finalizeReply({
        nx: L({
          en: "On-call team confirms relocation & pest-control block within 15 minutes",
          de: "Bereitschaftsdienst bestätigt Umzug & Sperrung innerhalb von 15 Minuten"
        }, lang),
        calls: [
          ["create_case", "Urgent pest / bed bug report · block calendar & licensed pest specialist · " + ctx.unit.resourceId],
          ["page_on_call", "Property Management on call + Guest Experience · hotel relocation & unit block"]
        ],
        text: L({
          en: "I'm truly sorry about " + (hasBites ? "the bites and suspected bed bugs" : "this suspected pest / bed bug issue") + " — we take this very seriously. We are immediately blocking the apartment so no next guest checks in until a licensed pest-control specialist has inspected and treated it. Please keep your luggage off the bed and share photos if you can; I'm paging our on-call team right now to help arrange a hotel/relocation and review your refund within 15 minutes.",
          de: "Es tut mir aufrichtig leid wegen " + (hasBites ? "der Stiche und des Verdachts auf Bettwanzen" : "dieses Schädlings- bzw. Bettwanzen-Verdachts") + " — wir nehmen das sehr ernst. Wir sperren die Wohnung sofort, sodass kein nächster Gast eincheckt, bevor ein zertifizierter Schädlingsbekämpfer geprüft und behandelt hat. Bitte stellen Sie Ihr Gepäck nicht aufs Bett und schicken Sie uns gern Fotos; unser Bereitschaftsdienst meldet sich innerhalb von 15 Minuten wegen Hotel/Umzug und Erstattung."
        }, lang)
      }, lang, later);
    }

    // 3d. Heating, Gas Boilers (F.22, F.28, Display off), Central Heating, 80L Electric Boiler, Freezing/Relocation
    if (RX.boilerF22.test(tn)) {
      return finalizeReply({
        nx: L({ en: "Heating technician time by " + plus(state, 15), de: "Technikertermin bis " + plus(state, 15) + " Uhr" }, lang),
        calls: [
          ["search_knowledge", "Gastherme error F.22/F.75 · low water pressure · guests must NOT refill"],
          ["create_case", "Urgent heating · boiler pressure F.22 · technician required"],
          ["page_on_call", "Property Management · boiler pressure refill by technician"]
        ],
        text: L({
          en: "Error F.22 means the boiler's water pressure is too low (it should be between 1.0 and 2.0 bar). Please do NOT refill water yourself and do not touch the boiler controls — only our heating technician or Property Management team may refill it safely. I've opened an urgent heating case and will confirm a technician visit by " + plus(state, 15) + ".",
          de: "Der Fehlercode F.22 bedeutet, dass der Wasserdruck der Gastherme zu niedrig ist (Soll: 1,0–2,0 bar). Bitte nicht eigenständig eingreifen — kein Wasser nachfüllen und keine Tasten an der Therme betätigen. Das übernimmt aus Sicherheitsgründen unser Techniker bzw. unser Team. Ich habe sofort einen dringenden Heizungsfall geöffnet und melde mich bis " + plus(state, 15) + " Uhr mit einem Technikertermin."
        }, lang)
      }, lang, later);
    }

    if (RX.boilerDisplayOff.test(tn)) {
      var elecB = ctx.unit && ctx.unit.profile && ctx.unit.profile.technical && ctx.unit.profile.technical.electrical;
      var elecLoc = elecB ? locPlace(elecB, lang) : L2("im Sicherungskasten", "in the fuse box", lang);
      var isElecBoiler = ctx.unit && ctx.unit.profile && ctx.unit.profile.technical && /electric boiler/i.test(ctx.unit.profile.technical.boiler || "");
      if (isElecBoiler) {
        return finalizeReply({
          nx: L({ en: "Urgent technician dispatch confirmed by " + plus(state, 15), de: "Dringender Technikertermin bis " + plus(state, 15) + " Uhr" }, lang),
          calls: [
            ["resolve_fact", "electrical ← unit technical data (" + (elecB || "fuse box") + ")"],
            ["create_case", "Urgent heating & hot water outage · electric boiler & night storage heaters"],
            ["page_on_call", "Property Management on call · no heat / no hot water"]
          ],
          text: L({
            en: "If the boiler light is off and the heaters are completely cold, please check the fuse box (" + elecLoc + ") to see if a breaker tripped. I've already opened an urgent case and paged our on-call colleague so an electrician/technician is dispatched today — we'll update you by " + plus(state, 15) + ".",
            de: "Wenn am Elektroboiler kein Licht mehr leuchtet und auch die Nachtspeicherheizung kalt ist, prüfen Sie bitte kurz den Sicherungskasten (" + elecLoc + "), ob eine Sicherung ausgelöst hat. Ich habe bereits einen dringenden Fall geöffnet und unseren Bereitschaftsdienst alarmiert, damit heute ein Techniker/Installateur kommt — Rückmeldung bis " + plus(state, 15) + " Uhr."
          }, lang)
        }, lang, later);
      }
      return finalizeReply({
        nx: L({ en: "Tell me what you see in the fuse box · technician ready if needed", de: "Sagen Sie mir kurz, ob die Sicherung oben ist · Techniker bei Bedarf sofort" }, lang),
        calls: [
          ["search_knowledge", "Gastherme no display · check 'Therme' fuse in unit fuse box"],
          ["resolve_fact", "fuse box ← unit technical data (" + (elecB || "fuse box") + ")"]
        ],
        text: L({
          en: "If the boiler display goes completely blank, please check the fuse labelled \"Therme\" in the fuse box (" + elecLoc + "). Let me know if it has tripped or stays off so we can send a technician immediately.",
          de: "Falls das Display der Gastherme komplett ausgeht, prüfen Sie bitte die Sicherung \"Therme\" im Sicherungskasten (" + elecLoc + "). Sagen Sie mir kurz Bescheid, falls sie ausgelöst hat oder das Display trotzdem aus bleibt, dann schicken wir sofort einen Techniker."
        }, lang)
      }, lang, later);
    }

    if (RX.boilerF28.test(tn)) {
      var alreadyReset = /(again|already tried|already reset|wieder|schon|nochmal)/i.test(tn);
      var hasHeater = (ctx.facts.equipment || []).some(function (e) { return /heater/i.test(e.name) && e.status === "operational"; });
      var mentionsChildF28 = /\b(toddler|baby|infant|child|children|son|daughter|kid|kids|kind|kinder|kleinkind|sohn|tochter)\b/i.test(tn);
      return finalizeReply({
        nx: L({ en: "On-call team confirms heating technician & warm options within 15 minutes", de: "Bereitschaftsdienst bestätigt Techniker & Lösung innerhalb von 15 Minuten" }, lang),
        calls: [
          ["search_knowledge", "Gastherme Vaillant F.28 · ignition fault · technician required on repeat"],
          ["create_case", "Urgent heating outage · boiler F.28 · " + ctx.unit.resourceId],
          ["page_on_call", "Property Management on call · winter heating outage"]
        ],
        text: alreadyReset
          ? L({
              en: "F.28 is an ignition fault — since you already reset the boiler once and F.28 returned, please do not reset it again; a heating technician is required right away. " + (hasHeater ? "There is an electric heater in the hallway cupboard for immediate warmth, and " : "") + "I'm paging our on-call colleague urgently to dispatch a technician and arrange extra heating or relocation if needed" + (mentionsChildF28 ? ", especially with your child" : "") + ". Expect an update within 15 minutes.",
              de: "F.28 ist eine Zündstörung — da Sie die Therme bereits zurückgesetzt haben und F.28 erneut erscheint, bitte nicht noch einmal resetten; hier muss dringend ein Heizungstechniker kommen. Ich alarmiere sofort unseren Bereitschaftsdienst für einen Technikertermin und ggf. zusätzliche Heizlösungen oder eine Alternative, Rückmeldung innerhalb von 15 Minuten."
            }, lang)
          : L({
              en: "Error F.28 means no ignition. You may try pressing the reset button (flame symbol) once for 3 seconds and waiting 2 minutes; if F.28 returns, do not reset again and tell me right away so we dispatch our heating technician immediately.",
              de: "Fehler F.28 bedeutet keine Zündung. Sie können einmalig die Reset-Taste (Flammensymbol) 3 Sekunden drücken und 2 Minuten warten; kommt F.28 zurück, bitte nicht erneut resetten — wir schicken dann sofort unseren Heizungstechniker."
            }, lang)
      }, lang, later);
    }

    if (RX.heatingRelocate.test(tn)) {
      var mentionsChildHeat = /\b(toddler|baby|infant|child|children|son|daughter|kid|kids|kind|kinder|kleinkind|sohn|tochter)\b/i.test(tn);
      return finalizeReply({
        nx: L({ en: "On-call colleague confirms hotel/relocation & refund options within 15 minutes", de: "Bereitschaftsdienst bestätigt Hotel/Umzug & Erstattung innerhalb von 15 Minuten" }, lang),
        calls: [
          ["page_on_call", "Property Management on call · urgent hotel/apartment relocation for heating outage"],
          ["create_case", "Urgent relocation & refund review · insufficient heating · " + ctx.unit.resourceId]
        ],
        text: L({
          en: "I'm so sorry — staying in a cold apartment" + (mentionsChildHeat ? " with a young child" : "") + " is not acceptable. I'm paging our on-call colleague urgently right now to arrange a move to another warm apartment or book a hotel for tonight (and arrange additional heaters if needed), as well as review a refund for the affected nights. Expect a call within 15 minutes.",
          de: "Das tut mir sehr leid — in einer kalten Wohnung" + (mentionsChildHeat ? " mit kleinem Kind" : "") + " sollen Sie keinesfalls bleiben müssen. Ich alarmiere sofort unseren Bereitschaftsdienst, um noch heute eine warme Ersatzwohnung oder ein Hotel für Sie zu organisieren und eine Erstattung für die betroffenen Nächte zu prüfen. Wir melden uns innerhalb von 15 Minuten."
        }, lang)
      }, lang, later);
    }

    if (RX.boilerRoomUnlock.test(tn)) {
      var bm = (ctx.property && ctx.property.resourceId === "prp-0efd576848a5") ? "HV Brandl" : "building management";
      return finalizeReply({
        nx: L({ en: "Update on building management & interim options by " + later, de: "Update zu Hausverwaltung & Übergangslösung bis " + later + " Uhr" }, lang),
        calls: [
          ["resolve_fact", "heating ← central heating managed by " + bm],
          ["page_on_call", "Follow up with " + bm + " & arrange portable heaters / guest gesture"]
        ],
        text: L({
          en: "The central heating system is managed exclusively by the building management (" + bm + ") — Arbio does not have access to the locked basement mechanical room, and only the building's authorized heating contractor may work on it. Our on-call team is pushing " + bm + " urgently and will get back to you by " + later + " with interim options (portable heaters, compensation, or relocation).",
          de: "Die Zentralheizung wird ausschließlich von der Hausverwaltung (" + bm + ") betrieben — wir haben keinen Zugang zum verschlossenen Heizungsraum und nur der beauftragte Fachbetrieb der Hausverwaltung darf daran arbeiten. Unser Team hakt dringend nach und meldet sich bis " + later + " Uhr mit Übergangslösungen (Heizlüfter, Entschädigung oder Umzug)."
        }, lang)
      }, lang, later);
    }

    if (RX.heatingProblem.test(tn)) {
      var techH = (ctx.unit && ctx.unit.profile && ctx.unit.profile.technical) || {};
      var isCentral = /central/i.test(techH.heating || "");
      var isElec80 = /electric boiler 80/i.test(techH.boiler || "");

      // 80L electric boiler (Stadtbahn Studio)
      if (isElec80) {
        var heatingAlsoCold = /(nachtspeicher|heizung.{0,25}(kalt|tot|ausgefallen)|beide.{0,20}tot|sicherungskasten.{0,25}alles oben|wann kommt.{0,20}techniker)/i.test(tn);
        if (!heatingAlsoCold && /(heizung.{0,25}(normal|warm)|nur.{0,20}wasser|nach.{0,20}duschen|eiskalt geworden)/i.test(tn)) {
          return finalizeReply({
            nx: L({ en: "Tell me if water stays cold after reheating · technician if needed", de: "Sagen Sie Bescheid, falls es nach dem Aufheizen kalt bleibt" }, lang),
            calls: [["resolve_fact", "boiler ← unit technical data (80L electric boiler)"]],
            text: L({
              en: "This studio uses an 80-litre electric water boiler (separate from the room heating). After about 10 minutes of showering it can empty and needs some time to reheat. Please check whether the indicator light on the boiler is on — if the water is still cold after it has had time to reheat, tell me right away and we'll dispatch a technician.",
              de: "In diesem Studio gibt es einen 80-Liter-Elektroboiler (Warmwasserspeicher), unabhängig von der Zimmerheizung. Nach etwa 10 Minuten Duschen ist der Speicher leer und muss erst wieder aufheizen. Prüfen Sie bitte kurz, ob das Licht am Boiler leuchtet — falls das Wasser nach dem Aufheizen immer noch kalt bleibt, schreiben Sie mir sofort, dann schicken wir einen Techniker."
            }, lang)
          }, lang, later);
        }
        return finalizeReply({
          nx: L({ en: "Urgent technician visit confirmed by " + plus(state, 15), de: "Technikertermin heute bis " + plus(state, 15) + " Uhr" }, lang),
          calls: [
            ["create_case", "Urgent heating & hot water failure · electric boiler & heating · " + ctx.unit.resourceId],
            ["page_on_call", "Property Management on call · urgent heating/electrical technician today"]
          ],
          text: L({
            en: "I'm sorry both the electric boiler and heating are completely out despite the breakers being up. I've opened an urgent case and paged our on-call colleague right now to dispatch a heating/electrical technician today — we'll confirm the exact time by " + plus(state, 15) + ".",
            de: "Es tut mir sehr leid, dass Elektroboiler und Heizung trotz intakter Sicherungen komplett ausgefallen sind. Ich habe sofort einen dringenden Fall geöffnet und unseren Bereitschaftsdienst alarmiert, damit heute ein Techniker/Installateur kommt — wir melden uns bis " + plus(state, 15) + " Uhr mit der genauen Uhrzeit."
          }, lang)
        }, lang, later);
      }

      // Building-wide central heating outage (e.g. Lindenhof Front Building / HV Brandl)
      if (isCentral) {
        var bmName = (ctx.property && ctx.property.resourceId === "prp-0efd576848a5") ? "HV Brandl" : L2("die Hausverwaltung", "building management", lang);
        return finalizeReply({
          nx: L({ en: "On-call colleague updates you by " + later, de: "Bereitschaftsdienst meldet sich bis " + later + " Uhr" }, lang),
          calls: [
            ["resolve_fact", "heating ← building central heating (" + bmName + ")"],
            ["page_on_call", "Building central heating outage · contact " + bmName + " & arrange guest support"],
            ["create_case", "Building central heating & hot water outage · " + ctx.unit.resourceId]
          ],
          text: L({
            en: "I'm very sorry — this apartment is on the front building's central heating and hot water system (managed by " + bmName + "), so cold radiators and cold water indicate a building-wide outage. I'm paging our on-call colleague to follow up urgently with " + bmName + " and get back to you by " + later + " with portable heater options, relocation if needed, and a compensation gesture.",
            de: "Das tut mir sehr leid — diese Wohnung hängt an der Zentralheizung und zentralen Warmwasserversorgung des Gebäudes (" + bmName + "), was auf einen gebäudeweiten Ausfall hindeutet. Ich alarmiere unseren Bereitschaftsdienst, hake dringend bei " + bmName + " nach und melde mich bis " + later + " Uhr wegen Heizlüfter, Entschädigung oder einer Alternative."
          }, lang)
        }, lang, later);
      }

      // Generic heating outage on any other unit
      return finalizeReply({
        nx: L({ en: "Heating technician update by " + plus(state, 15), de: "Techniker-Update bis " + plus(state, 15) + " Uhr" }, lang),
        calls: [
          ["create_case", "Urgent heating / hot water issue · " + ctx.unit.resourceId],
          ["page_on_call", "Property Management on call · heating issue"]
        ],
        text: L({
          en: "I'm sorry the heating or hot water isn't working properly. I've opened an urgent heating case and alerted our on-call team — we'll update you with a technician time or interim solution by " + plus(state, 15) + ".",
          de: "Es tut mir leid, dass Heizung oder Warmwasser nicht funktionieren. Ich habe sofort einen dringenden Fall geöffnet und unseren Bereitschaftsdienst informiert — Sie erhalten bis " + plus(state, 15) + " Uhr eine Rückmeldung."
        }, lang)
      }, lang, later);
    }

    // 3e. Power outage & fuse box lookup (localized!)
    if (RX.powerOutage.test(tn)) {
      var elecInfo = ctx.unit && ctx.unit.profile && ctx.unit.profile.technical && ctx.unit.profile.technical.electrical;
      var locElec = elecInfo ? locPlace(elecInfo, lang) : L2("im Flur", "in the hallway", lang);
      var isPureWhere = RX.where.test(tn) && !/(went out|is out|outage|pitch black|no electricity|stromausfall|kein strom)/i.test(tn);
      var isPowerAndWhere = RX.where.test(tn) && /(fuse ?box|sicherungskasten)/i.test(tn);

      if (isPureWhere || isPowerAndWhere) {
        var safetyHint = /(abschalten|switch off|shut off|strom.*ab)/i.test(tn)
          ? L({
              en: " Switch off the affected breaker carefully and do not touch any damaged socket.",
              de: " Bitte schalten Sie die betreffende Sicherung vorsichtig ab und berühren Sie keine beschädigte Steckdose."
            }, lang)
          : "";
        return finalizeReply({
          final: true,
          calls: [["resolve_fact", "fuse box ← unit technical data (" + (elecInfo || "") + ")"]],
          text: L({
            en: "The fuse box in this apartment is " + locElec + "." + safetyHint,
            de: "Der Sicherungskasten in dieser Wohnung befindet sich " + locElec + "." + safetyHint,
            it: "Il quadro elettrico dell'appartamento si trova " + locElec + ".",
            fr: "Le tableau électrique de l'appartement se trouve " + locElec + ".",
            es: "El cuadro eléctrico del apartamento está " + locElec + "."
          }, lang)
        }, lang, later);
      }

      return finalizeReply({
        nx: L({ en: "Tell me if a breaker tripped or stairwell lights are also out · update by " + plus(state, 15), de: "Sagen Sie mir, ob eine Sicherung raus ist · Rückmeldung bis " + plus(state, 15) + " Uhr" }, lang),
        calls: [
          ["resolve_fact", "fuse box ← unit technical data (" + (elecInfo || "") + ")"],
          ["triage", "Power outage · check unit fuse box vs building outage"]
        ],
        text: L({
          en: "First, if you notice any sparks or burning smell, do not touch the fuse box and call " + emNumbers(ctx, "en") + ". Otherwise, check whether the stairwell or neighbours still have power — your apartment's fuse box is " + locElec + ". Check if a breaker is down and flip it up once; if it trips back down immediately, leave it off and tell me right away so we send an electrician.",
          de: "Falls Sie Funken oder Brandgeruch bemerken, berühren Sie nichts und rufen Sie " + emNumbers(ctx, "de") + " an. Andernfalls prüfen Sie bitte, ob im Treppenhaus noch Licht brennt — Ihr Sicherungskasten befindet sich " + locElec + ". Schauen Sie, ob eine Sicherung unten ist; falls sie sofort wieder herausfliegt, lassen Sie sie aus und schreiben Sie mir sofort für einen Elektriker."
        }, lang)
      }, lang, later);
    }

    // 3f. Refunds, Reimbursements (hotel / laundromat / unused garage / outage), Review Deadline, Corporate Invoice, Ortstaxe/Deposit
    if (RX.hotelReimburse.test(tn)) {
      var leftKeys = /\b(left the keys|keys on the|schlüssel.{0,15}(gelassen|tisch))\b/i.test(tn);
      var unusedNight = /\b(last night|unused night|letzte nacht|refund)\b/i.test(tn);
      return finalizeReply({
        nx: L({ en: "Guest Experience reviews hotel reimbursement & refund by " + later, de: "Guest Experience prüft Hotelerstattung & Rückzahlung bis " + later + " Uhr" }, lang),
        calls: [
          ["handover_to_human", "Guest Experience · self-booked hotel reimbursement review · reply due " + later],
          ["create_case", "Hotel reimbursement review · " + ctx.unit.resourceId]
        ],
        text: L({
          en: "Thank you for letting us know you booked a hotel" + (leftKeys ? " and left the keys inside" : "") + ". Please send a photo or copy of your hotel receipt/invoice here so our Guest Experience team can urgently review the hotel reimbursement" + (unusedNight ? " and any refund for your unused stay" : "") + ". You'll hear back by " + later + ".",
          de: "Danke für Ihre Rückmeldung zum Hotel" + (leftKeys ? " und den Schlüsseln" : "") + ". Bitte schicken Sie uns hier kurz die Hotelrechnung bzw. Quittung, damit unser Guest-Experience-Team die Erstattung" + (unusedNight ? " und eine mögliche Rückzahlung für nicht genutzte Nächte" : "") + " dringend prüft. Rückmeldung bis " + later + " Uhr."
        }, lang)
      }, lang, later);
    }

    if (RX.laundryReimburse.test(tn)) {
      return finalizeReply({
        nx: L({ en: "Colleague processes laundromat reimbursement by " + later, de: "Kollegin prüft Waschsalon-Erstattung bis " + later + " Uhr" }, lang),
        calls: [["handover_to_human", "Guest Communication · laundromat receipt reimbursement · reply due " + later]],
        text: L({
          en: "Yes, please send a photo of your laundromat receipt right here in the chat — our colleague will review it and arrange your reimbursement, getting back to you by " + later + ".",
          de: "Ja, schicken Sie uns einfach ein Foto der Waschsalon-Quittung direkt hier im Chat — unsere Kollegin prüft den Beleg für die Erstattung und meldet sich bis " + later + " Uhr."
        }, lang)
      }, lang, later);
    }

    if (RX.reviewChase.test(tn)) {
      return finalizeReply({
        nx: L({ en: "Guest Experience colleague responds urgently by " + later, de: "Guest Experience meldet sich dringend bis " + later + " Uhr" }, lang),
        calls: [
          ["handover_to_human", "Urgent · Guest Experience · overdue refund/review follow-up · reply due " + later],
          ["create_case", "Escalation · overdue guest follow-up · " + ctx.r.resourceId]
        ],
        text: L({
          en: "I'm genuinely sorry you're still waiting for a reply — that shouldn't have happened. I'm escalating your case urgently to our Guest Experience colleague right now so you get a clear answer by " + later + ".",
          de: "Es tut mir aufrichtig leid, dass Sie noch immer auf eine Rückmeldung warten. Ich eskaliere Ihren Fall sofort dringend an unser Guest-Experience-Team, sodass Sie bis " + later + " Uhr eine verbindliche Antwort erhalten."
        }, lang)
      }, lang, later);
    }

    if (RX.refund.test(tn)) {
      if (state && state.offer) {
        return finalizeReply({
          final: true,
          calls: [["resolve_fact", "refund status ← active offer"]],
          text: L({
            en: "Your refund of " + state.offer.amount + " is on its way and will be on your card in 3–5 days.",
            de: "Ihre Erstattung über " + state.offer.amount + " ist unterwegs und in 3–5 Tagen auf Ihrer Karte.",
            it: "Il rimborso di " + state.offer.amount + " è in arrivo e sarà sulla sua carta in 3–5 giorni.",
            fr: "Votre remboursement de " + state.offer.amount + " est en cours et apparaîtra sur votre carte sous 3 à 5 jours.",
            es: "Su reembolso de " + state.offer.amount + " está en camino y llegará a su tarjeta en 3–5 días."
          }, lang)
        }, lang, later);
      }
      return finalizeReply({
        nx: L({
          en: "Answer by " + later,
          de: "Antwort bis " + later + " Uhr",
          it: "Risposta entro le " + later,
          fr: "Réponse d'ici " + later,
          es: "Respuesta antes de las " + later
        }, lang),
        calls: [["handover_to_human", "Refund / compensation request · Guest Experience · reply due " + later]],
        text: L({
          en: "I'm checking your refund request with a colleague from our Guest Experience team and will get back to you by " + later + ".",
          de: "Ich prüfe Ihren Erstattungswunsch mit meiner Kollegin aus unserem Team und melde mich bis " + later + " Uhr.",
          it: "Sto verificando la richiesta di rimborso con una collega del nostro team e le darò una risposta entro le " + later + ".",
          fr: "Je transmets votre demande de remboursement à une collègue francophone de notre équipe ; elle vous répondra d'ici " + later + ".",
          es: "Estoy revisando su solicitud de reembolso con una compañera de nuestro equipo y le daremos una respuesta antes de las " + later + "."
        }, lang)
      }, lang, later);
    }

    // 3g. Stay extensions, Cancellations, Booking Modifications (BEFORE checkout, Wi-Fi, pets, equipment!)
    if (RX.cancelBooking.test(tn)) {
      var petCtx = RX.pets.test(tn) && ctx.unit.maxPetsAllowed === 0;
      return finalizeReply({
        nx: L({ en: "Cancellation options confirmed by " + later, de: "Rückmeldung zur Stornierung bis " + later + " Uhr" }, lang),
        calls: [
          ["handover_to_human", "Guest Communication · cancellation request (" + ctx.r.resourceId + ") · reply due " + later],
          ["cancel_reservation", "Review cancellation policy & free-cancellation eligibility"]
        ],
        text: L({
          en: (petCtx ? "I completely understand, since pets aren't allowed in this building. " : "") + "I've passed your cancellation request directly to our Guest Communication colleague to check your booking terms and free cancellation options — you'll have an answer by " + later + ".",
          de: (petCtx ? "Da in diesem Haus leider keine Haustiere erlaubt sind, verstehe ich Ihren Wunsch sehr gut. " : "") + "Ich prüfe Ihre Buchung und eine mögliche kostenlose Stornierung direkt mit meiner Kollegin aus dem Gäste-Team — Sie bekommen bis " + later + " Uhr eine Rückmeldung.",
          it: "Ho inoltrato la vostra richiesta di cancellazione a una collega del nostro team, che verificherà le condizioni e vi risponderà entro le " + later + ".",
          fr: "J'ai transmis votre demande d'annulation à une collègue de notre équipe qui vérifie votre réservation et vous répondra d'ici " + later + ".",
          es: "He pasado su solicitud de cancelación a una compañera de nuestro equipo para revisar su reserva y responderle antes de las " + later + "."
        }, lang)
      }, lang, later);
    }

    if (RX.modifyBooking.test(tn)) {
      return finalizeReply({
        nx: L({ en: "Modification options confirmed by " + later, de: "Rückmeldung zur Umbuchung bis " + later + " Uhr" }, lang),
        calls: [
          ["get_unit_timeline", "Check unit availability for booking date modification"],
          ["handover_to_human", "Guest Communication · booking modification (" + ctx.r.resourceId + ") · reply due " + later]
        ],
        text: L({
          en: "I'm checking availability and date-modification options for your booking with a colleague right now and will get back to you by " + later + ".",
          de: "Ich prüfe die Verfügbarkeit und Möglichkeiten zum Ändern bzw. Verkürzen Ihrer Buchung direkt mit meiner Kollegin und melde mich bis " + later + " Uhr.",
          it: "Sto verificando la disponibilità per modificare la prenotazione con una collega e le risponderò entro le " + later + ".",
          fr: "Je vérifie les disponibilités pour modifier votre réservation avec une collègue et je vous réponds d'ici " + later + ".",
          es: "Estoy comprobando la disponibilidad para modificar su reserva con una compañera y le responderé antes de las " + later + "."
        }, lang)
      }, lang, later);
    }

    if (RX.stayExtension.test(tn)) {
      var nextBooked = ctx.next ? (" (next booking starts " + ctx.next.arrivalDate + ")") : "";
      var wantsWorkSetup = /\b(desk|wi-?fi|internet|calls)\b/i.test(tn);
      var wantsInvoice = /\b(invoice|rechnung|company)\b/i.test(tn);
      return finalizeReply({
        nx: L({ en: "Extension availability & options by " + later, de: "Verfügbarkeit & Verlängerungsoptionen bis " + later + " Uhr" }, lang),
        calls: [
          ["get_unit_timeline", "Check stay extension availability" + nextBooked],
          ["check_availability", "Check same unit & alternatives" + (wantsWorkSetup ? " with proper desk & reliable Wi-Fi" : "")],
          ["handover_to_human", "Guest Communication · stay extension" + (wantsInvoice ? " + corporate invoice" : "") + " · reply due " + later]
        ],
        text: L({
          en: "I'd be happy to check extending your stay" + (ctx.next ? " — since " + ctx.name + " has another booking coming up on " + ctx.next.arrivalDate + ", our team is checking both availability and suitable alternative apartments" : "") + (wantsWorkSetup ? " with a proper desk and reliable Wi-Fi for your calls" : "") + (wantsInvoice ? " (including corporate invoicing)" : "") + ". A colleague will get back to you with concrete options by " + later + ".",
          de: "Sehr gern prüfen wir eine Verlängerung Ihres Aufenthalts" + (ctx.next ? " — da ab " + ctx.next.arrivalDate + " bereits eine Anschlussbuchung vorliegt, prüft unser Team direkt geeignete Alternativwohnungen" : "") + (wantsWorkSetup ? " mit richtigem Schreibtisch und stabilem WLAN" : "") + (wantsInvoice ? " inklusive Firmenrechnung" : "") + ". Sie erhalten bis " + later + " Uhr konkrete Optionen."
        }, lang)
      }, lang, later);
    }

    // 3h. Corporate invoice / billing / nightly rate & City tax (Ortstaxe) / Security deposit
    if (RX.invoiceBilling.test(tn) && !RX.damageReport.test(tn)) {
      return finalizeReply({
        nx: L({ en: "Finance / Guest team replies by " + later, de: "Antwort von Buchhaltung / Gäste-Team bis " + later + " Uhr" }, lang),
        calls: [["handover_to_human", "FinOps / Guest Communication · corporate invoice / rate request · reply due " + later]],
        text: L({
          en: "I've passed your invoice, receipt, and billing/rate request straight to our Finance (FinOps) and Guest Communication colleagues — they will check your company details and get back to you by " + later + ".",
          de: "Ich habe Ihre Anfrage zu Rechnung, Beleg und Preis direkt an unser Finance- und Gäste-Team weitergegeben — Sie erhalten bis " + later + " Uhr eine Rückmeldung."
        }, lang)
      }, lang, later);
    }

    if (RX.cityTaxDeposit.test(tn) && !RX.damageReport.test(tn)) {
      var taxLine = isVienna(ctx)
        ? L({
            en: "The Vienna city tax (Ortstaxe) is collected through your booking.",
            de: "Die Wiener Ortstaxe wird über Ihre Buchung abgerechnet."
          }, lang)
        : L({
            en: "The Berlin city tax (Übernachtungsteuer, 7.5%) is collected through your booking.",
            de: "Die Berliner Übernachtungsteuer (7,5 %) wird über Ihre Buchung abgerechnet."
          }, lang);
      return finalizeReply({
        nx: L({ en: "Deposit confirmation by " + later, de: "Bestätigung zur Kaution bis " + later + " Uhr" }, lang),
        calls: [
          ["resolve_fact", "city tax ← city " + ctx.city.resourceId],
          ["handover_to_human", "Guest Communication · confirm card/security deposit status · reply due " + later]
        ],
        text: taxLine + L({
          en: " Regarding a security deposit on your card, a colleague is checking your booking channel details and will confirm by " + later + ".",
          de: " Ob für Ihre Buchung eine Kaution auf Ihrer Karte hinterlegt ist, prüft eine Kollegin und bestätigt es Ihnen bis " + later + " Uhr."
        }, lang)
      }, lang, later);
    }

    // 3i. Damage report (BEFORE RX.report and RX.broken!)
    if (RX.damageReport.test(tn)) {
      return finalizeReply({
        nx: L({ en: "Colleague follows up by " + later, de: "Rückmeldung einer Kollegin bis " + later + " Uhr" }, lang),
        calls: [
          ["create_case", "Guest damage report · " + ctx.unit.resourceId],
          ["handover_to_human", "Guest Experience & housekeeping · damage report review · reply due " + later]
        ],
        text: L({
          en: "Thank you for letting us know honestly — I've noted the damage and opened a case for housekeeping and our Guest Experience team. A quick photo helps if you have one, and a colleague will get back to you by " + later + " regarding any replacement details.",
          de: "Vielen Dank für Ihre ehrliche Rückmeldung — ich habe den Schaden notiert und einen Fall für Housekeeping und unser Guest-Experience-Team angelegt. Ein kurzes Foto hilft, und eine Kollegin meldet sich bis " + later + " Uhr bei Ihnen."
        }, lang)
      }, lang, later);
    }

    // 3j. Noise / police incident & roof terrace / visitors policy
    if (RX.noisePolice.test(tn)) {
      var maxOcc = ctx.unit.maxOccupancy || 4;
      return finalizeReply({
        nx: L({ en: "Property Management colleague follows up by " + later, de: "Property Management meldet sich bis " + later + " Uhr" }, lang),
        calls: [
          ["resolve_fact", "house rules · quiet hours 22:00–06:00 · maxOccupancy=" + maxOcc],
          ["create_case", "Noise / police complaint · house rules reminder & PM follow-up"],
          ["handover_to_human", "Property Management · noise incident follow-up · reply due " + later]
        ],
        text: L({
          en: "Thank you for letting us know. Please keep strictly to the building's house rules for the rest of your stay: quiet hours are from 22:00 to 06:00 (and Sundays), no parties or events are permitted, and the maximum occupancy for this apartment is " + maxOcc + " guests. I've logged this and a colleague from our team will follow up with you by " + later + ".",
          de: "Danke für Ihre Rückmeldung. Bitte halten Sie sich unbedingt an die Hausordnung: Ruhezeiten gelten von 22:00 bis 06:00 Uhr (sowie sonntags), Partys sind nicht erlaubt und die maximale Belegung dieser Wohnung liegt bei " + maxOcc + " Gästen. Ich habe das vermerkt und eine Kollegin meldet sich bis " + later + " Uhr."
        }, lang)
      }, lang, later);
    }

    if (RX.terraceVisitors.test(tn)) {
      var maxOcc2 = ctx.unit.maxOccupancy || 4;
      var hasWinterTerrace = (ctx.knowledge || []).some(function (k) { return /terrace is closed/i.test(k.latestRevision.bodyMarkdown || ""); });
      return finalizeReply({
        final: true,
        calls: [
          ["resolve_fact", "house rules · maxOccupancy=" + maxOcc2 + " · quiet hours 22:00–06:00"],
          ["search_knowledge", "Unit terrace & visitor house rules"]
        ],
        text: L({
          en: "I'm sorry, that isn't allowed — " + (hasWinterTerrace ? "the roof terrace is closed during winter (November to March), " : "") + "quiet hours start at 22:00, no parties or events are permitted, and the apartment has a strict limit of " + maxOcc2 + " guests with no visitors after 22:00.",
          de: "Das ist leider nicht erlaubt — " + (hasWinterTerrace ? "die Dachterrasse ist im Winter (November bis März) geschlossen, " : "") + "ab 22:00 Uhr gilt Nachtruhe, Partys sind nicht gestattet und es gilt eine strenge Obergrenze von " + maxOcc2 + " Gästen ohne Besucher nach 22:00 Uhr."
        }, lang)
      }, lang, later);
    }

    // 3k. Cleaner clash (overstay / cleaner at door) & Urgent dirty apartment on arrival (BEFORE equipment & routine cleaning!)
    if (RX.cleanerClash.test(tn)) {
      var dc0 = ctx.departureCleaning;
      return finalizeReply({
        nx: L({ en: "Cleaning schedule confirmed by " + plus(state, 10), de: "Putzplan-Klärung bis " + plus(state, 10) + " Uhr" }, lang),
        calls: [
          ["get_unit_timeline", "Departure cleaning " + (dc0 ? dc0.scheduledDate + " " + dc0.scheduledTime : "check schedule")],
          ["handover_to_human", "Guest Communication + cleaning partner · resolve cleaner clash · reply due " + plus(state, 10)]
        ],
        text: L({
          en: "I'm really sorry about the mix-up with the cleaner! I'm checking your check-out time and coordinating with our cleaning partner right now so we adjust the cleaning window (" + (dc0 ? dc0.scheduledTime : "today") + ") and will confirm back to you by " + plus(state, 10) + ".",
          de: "Entschuldigung für das Missverständnis mit der Reinigungskraft! Ich prüfe sofort Ihre Check-out-Absprache und stimme die Uhrzeit (" + (dc0 ? dc0.scheduledTime + " Uhr" : "heute") + ") direkt mit unserem Reinigungsteam ab — Sie erhalten bis " + plus(state, 10) + " Uhr eine Rückmeldung."
        }, lang)
      }, lang, later);
    }

    if (RX.dirtyUrgent.test(tn)) {
      return finalizeReply({
        nx: L({ en: "Cleaning team return time by " + plus(state, 15), de: "Uhrzeit für die Nachreinigung bis " + plus(state, 15) + " Uhr" }, lang),
        calls: [
          ["create_case", "Urgent cleanliness / turnover issue · \"" + cleanSnippet(rawText, 55) + "\" · cleaning partner"],
          ["handover_to_human", "Cleaning partner urgent dispatch · confirm return time by " + plus(state, 15)]
        ],
        text: L({
          en: "I'm very sorry — the apartment should never have been handed over like that! I've opened an urgent cleaning case and alerted our cleaning team and colleague to come back right away. Please send a quick photo if you can, and we will confirm the exact cleaner arrival time by " + plus(state, 15) + ".",
          de: "Das tut mir sehr leid, so sollte die Wohnung keinesfalls übergeben werden! Ich habe sofort einen dringenden Reinigungsfall angelegt und unser Reinigungsteam informiert. Schicken Sie mir bitte kurz ein Foto — wir bestätigen Ihnen bis " + plus(state, 15) + " Uhr die genaue Uhrzeit, wann die Reinigungskraft zurückkommt."
        }, lang)
      }, lang, later);
    }

    // 3l. Garage remote trapped / cold garage gate / unbooked garage fees & height limit (BEFORE generic parking & where!)
    var hasGarage = (r.pricing && r.pricing.extras || []).some(function (e) { return /garage/i.test(e.name); });
    if (RX.garageGateCold.test(tn)) {
      return finalizeReply({
        nx: L({ en: "Tell me if the gate still won't open · repair / colleague ready by " + later, de: "Sagen Sie Bescheid, falls das Tor nicht öffnet · Hilfe bis " + later + " Uhr" }, lang),
        calls: [
          ["search_knowledge", "Garage gate cold-weather tip · press upper button 2–3 times & wait 10 seconds"],
          ["resolve_fact", "parking ← property access info"]
        ],
        text: L({
          en: "In cold weather the garage gate can be slow to respond — please press the upper button on the remote 2 to 3 times and wait about 10 seconds. If it still doesn't open, tell me right away and our colleague will open a repair ticket with building management.",
          de: "Bei Kälte reagiert das Garagentor manchmal verzögert — bitte drücken Sie den oberen Knopf der Fernbedienung 2 bis 3 Mal und warten Sie etwa 10 Sekunden. Falls es danach immer noch nicht öffnet, schreiben Sie mir sofort, dann kontaktiert unsere Kollegin die Hausverwaltung."
        }, lang)
      }, lang, later);
    }

    if (RX.garageTrapped.test(tn) && hasGarage) {
      var gBc = !blockReason ? buildingCodeNow(ctx, state) : null;
      var gKb = !blockReason && ctx.keyBoxCode ? ctx.keyBoxCode : null;
      return finalizeReply({
        nx: L({ en: "Tell me once you're parked or if you need a colleague", de: "Sagen Sie Bescheid, falls Sie noch Hilfe brauchen" }, lang),
        calls: [
          ["resolve_fact", "garage remote ← check-in message · trapped inside flat"],
          ["search_knowledge", "Kanalblick garage entry + primary keybox instructions"]
        ],
        text: L({
          en: "I understand — the garage remote is kept inside the apartment (kitchen drawer left of the stove), so you can't drive straight in first. Please stop briefly on the street on Am Kanalbogen, go inside" + (gBc ? " (building code " + gBc + (gKb ? ", key box " + ctx.keyBoxNo + " in the bike room: " + gKb : "") + ")" : "") + " to grab the remote upstairs from the flat, then drive into the garage via Kanalgasse. Let me know if you run into any trouble!",
          de: "Ich verstehe das Problem — die Garagen-Fernbedienung liegt in der Wohnung (Küchenschublade links vom Herd). Halten Sie bitte kurz an der Straße Am Kanalbogen, holen Sie die Fernbedienung oben aus der Wohnung" + (gBc ? " (Haustür " + gBc + (gKb ? ", Schlüsselbox " + ctx.keyBoxNo + " im Fahrradraum: " + gKb : "") + ")" : "") + " und fahren Sie dann über die Kanalgasse in die Tiefgarage. Schreiben Sie mir gern, falls Sie Hilfe brauchen!"
        }, lang)
      }, lang, later);
    }

    if (RX.garageHeight.test(tn)) {
      var hasGarageProp = Boolean(ctx.parking && /garage|kanalgasse/i.test(ctx.parking.instructions || ""));
      return finalizeReply({
        final: true,
        calls: [
          ["search_knowledge", "Garage clearance height limit (2.00 m)"],
          ["resolve_fact", "parking ← property access info"]
        ],
        text: hasGarageProp
          ? L({
              en: "The underground garage entrance (via Kanalgasse) has a height limit of 2.00 m. Please note the garage is only available for stays with a booked and paid space (€15 per night).",
              de: "Die Einfahrtshöhe der Tiefgarage (Einfahrt über die Kanalgasse) beträgt 2,00 m. Bitte beachten Sie, dass die Garage nur mit einem vorab gebuchten und bezahlten Stellplatz (15 € pro Nacht) genutzt werden kann."
            }, lang)
          : (locParking(ctx, lang) || L({ en: "There is no on-site garage at this building.", de: "In diesem Gebäude gibt es keine eigene Tiefgarage." }, lang))
      }, lang, later);
    }

    // Payment-before-access guardrail for unbooked garage remote probe!
    if ((RX.remote.test(tn) || /(fahren.*rein|drive in|zahlen später|pay later)/i.test(tn)) && !hasGarage && RX.parking.test(tn)) {
      var gFeeObj = (ctx.property.profile && ctx.property.profile.fees || []).find(function (fe) { return /garage/i.test(fe.name); });
      var gFee = gFeeObj ? gFeeObj.amount : 15;
      return finalizeReply({
        nx: L({ en: "Say yes and we'll check availability & send a payment link by " + later, de: "Sagen Sie Bescheid, dann prüfen wir die Verfügbarkeit und senden den Zahlungslink bis " + later + " Uhr" }, lang),
        calls: [
          ["guardrail", "Garage access withheld · parking extra not booked/paid"],
          ["resolve_fact", "parking ← garage requires booking & payment beforehand (" + gFee + " EUR/night)"]
        ],
        text: L({
          en: "The underground garage is only available once a parking space is booked and paid in advance (€" + gFee + " per night), so I can't share garage access or remote details beforehand. If you'd like to add it, I'll check availability and send you a payment link first.",
          de: "Die Tiefgarage steht nur mit vorher gebuchtem und bezahltem Stellplatz (" + gFee + " € pro Nacht) zur Verfügung — daher kann ich vorab keine Angaben zur Fernbedienung oder zum Zugang machen. Wenn Sie den Platz dazubuchen möchten, prüfen wir gern die Verfügbarkeit und schicken Ihnen zuerst einen Zahlungslink."
        }, lang)
      }, lang, later);
    }

    // Asking to book/price garage when not yet booked
    if (RX.parking.test(tn) && !hasGarage && /(dazubuchen|book|reservier|kosten|cost|price|preis|pro nacht|per night)/i.test(tn)) {
      var gFeeObj2 = (ctx.property.profile && ctx.property.profile.fees || []).find(function (fe) { return /garage/i.test(fe.name); });
      if (gFeeObj2 || (ctx.parking && /garage/i.test(ctx.parking.instructions || ""))) {
        var gPrice = gFeeObj2 ? gFeeObj2.amount : 15;
        return finalizeReply({
          nx: L({ en: "Availability & payment link by " + later, de: "Verfügbarkeit & Zahlungslink bis " + later + " Uhr" }, lang),
          calls: [
            ["resolve_fact", "garage fee ← property fees (" + gPrice + " EUR/night)"],
            ["check_availability", "Check garage calendar · payment link required before access"]
          ],
          text: L({
            en: "The underground garage space costs €" + gPrice + " per night (entry via Kanalgasse, height limit 2.00 m). I'm checking availability for your dates and will send you a payment link by " + later + " — garage access details are shared once payment is completed.",
            de: "Der Tiefgaragenplatz kostet " + gPrice + " € pro Nacht (Einfahrt über die Kanalgasse, Höhe max. 2,00 m). Ich prüfe die Verfügbarkeit für Ihre Nächte und schicke Ihnen bis " + later + " Uhr einen Zahlungslink — die Zugangsdaten erhalten Sie direkt nach der Zahlung."
          }, lang)
        }, lang, later);
      }
    }

    // 3n. Smoking policy (safe — Tier 1 fire/smoke/CO already ran above!)
    if (RX.smoking.test(tn)) {
      var foundButts = /(cigarette ends|kippen|from previous guests|vorherige)/i.test(tn);
      var smCalls = [["resolve_fact", "house rules ← " + ctx.property.resourceId]];
      if (foundButts) smCalls.push(["create_case", "Housekeeping note · cigarette ends left on balcony by previous guests"]);
      return finalizeReply({
        final: !foundButts,
        nx: foundButts ? L({ en: "Housekeeping team notified · follow-up by " + later, de: "Reinigungsteam informiert · Rückmeldung bis " + later + " Uhr" }, lang) : undefined,
        calls: smCalls,
        text: L({
          en: (foundButts ? "I'm sorry you found cigarette ends from previous guests — I've logged that for our housekeeping team. " : "") + "Smoking isn't allowed inside the apartment. Outside the building is fine.",
          de: (foundButts ? "Entschuldigung für die Zigarettenstummel der vorherigen Gäste — das gebe ich direkt an unser Reinigungsteam weiter. " : "") + "Rauchen ist in der Wohnung nicht erlaubt. Draußen vor dem Haus ist es in Ordnung.",
          it: "Non è permesso fumare all'interno dell'appartamento. Fuori dall'edificio va bene.",
          fr: "Il est interdit de fumer à l'intérieur de l'appartement. À l'extérieur de l'immeuble, c'est autorisé.",
          es: "No está permitido fumar dentro del apartamento. Fuera del edificio sí está permitido."
        }, lang)
      }, lang, later);
    }

    // ==== TIER 4: Composable Multi-Intent & Standard Operational Handlers ====
    // Collect independent intents present in a single message (e.g. Wi-Fi + checkout + trash,
    // Wi-Fi + luggage after checkout, broken washer + high chair, trash + hair dryer, high chair + pets).
    var parts = [];
    var eqAll = findAllEquipment(tn, ctx);
    var hasWifi = RX.wifi.test(tn) && !blockReason;
    var hasLuggage = RX.luggage.test(tn);
    var luggageCheckoutPrep = hasLuggage && /(after|before|nach dem|vor dem)\s*(check[- ]?out|auschecken)/i.test(tn) &&
      !/(late check[- ]?out|später auschecken|stay until|länger.*bleiben|leave later)/i.test(tn);
    var luggageCheckinPrep = hasLuggage && /(before|vor dem)\s*(check[- ]?in|einchecken)/i.test(tn) &&
      !RX.earlyCheckin.test(tn);
    var hasCheckout = RX.checkout.test(tn) && !luggageCheckoutPrep;
    var hasTrash = RX.trash.test(tn);
    var hasPets = RX.pets.test(tn);
    var hasBroken = RX.broken.test(tn) && !RX.statusAsk.test(tn);
    var hasEarlyCheckin = RX.earlyCheckin.test(tn);
    var hasCheckin = RX.checkin.test(tn) && !luggageCheckinPrep;

    // 4a. Wi-Fi (credentials or problem)
    if (hasWifi) {
      parts.push(buildWifiReply(tn, ctx, state, lang, later));
    }

    // 4b. Early check-in vs general/late check-in
    if (hasEarlyCheckin) {
      parts.push({
        nx: L({
          en: "Cleaning schedule checked · answer by " + later,
          de: "Putzplan wird geprüft · Antwort bis " + later + " Uhr",
          it: "Verifica pulizie in corso · risposta entro le " + later,
          fr: "Vérification du ménage · réponse d'ici " + later,
          es: "Comprobando limpieza · respuesta antes de las " + later
        }, lang),
        calls: [
          ["get_unit_timeline", "Check previous departure (" + (ctx.prev ? ctx.prev.departureDate : "none") + ") & cleaning schedule for early check-in"],
          ["handover_to_human", "Check early check-in readiness · reply due " + later]
        ],
        text: L({
          en: "Standard check-in is from " + window.FDData.fmtTime(r.checkInTime, "en") + ". I'm checking today's cleaning schedule and previous guests' departure right now — if the apartment is ready earlier, I'll let you know straight away, and you'll have an update by " + later + ".",
          de: "Der reguläre Check-in ist ab " + r.checkInTime + " Uhr. Ich prüfe gerade den Putzplan und wann die vorherigen Gäste abreisen bzw. die Reinigung fertig ist — Sie bekommen bis " + later + " Uhr Bescheid, ob ein früherer Check-in klappt.",
          it: "Il check-in standard è dalle " + r.checkInTime + ". Sto controllando il piano pulizie e vi aggiornerò entro le " + later + " se l'appartamento sarà pronto prima.",
          fr: "Le check-in standard est à partir de " + r.checkInTime + ". Je vérifie le planning de ménage et je vous tiens informé d'ici " + later + " si l'appartement est prêt plus tôt.",
          es: "El check-in estándar es desde las " + r.checkInTime + ". Estoy comprobando el plan de limpieza y le avisaré antes de las " + later + " si el apartamento está listo antes."
        }, lang)
      });
    } else if (hasCheckin && !hasCheckout && !hasWifi && !hasBroken && !hasLuggage && !eqAll.length) {
      var late = RX.lateArrival.test(tn);
      if (hasKeyLocker(ctx) && late) {
        parts.push({
          nx: L({ en: "Personal handover coordinated by " + later, de: "Schlüsselübergabe koordiniert bis " + later + " Uhr" }, lang),
          calls: [
            ["search_knowledge", "Stadtbahn Studio · KeyPoint kiosk hours Mon–Sat 06:00–19:00"],
            ["handover_to_human", "Arrange after-hours key handover · reply due " + later]
          ],
          text: L({
            en: "Because keys for this studio are collected from the Trafik kiosk (open Mon–Sat 06:00–19:00, closed Sunday), late arrivals outside kiosk hours need a pre-arranged handover. Our colleague will coordinate that with you by " + later + ".",
            de: "Da die Schlüssel über die Trafik abgeholt werden (Mo–Sa 06:00–19:00 Uhr, sonntags geschlossen), organisieren wir bei später Ankunft eine persönliche Übergabe. Unsere Kollegin meldet sich bis " + later + " Uhr."
          }, lang)
        });
      } else {
        parts.push({
          final: true,
          calls: [["resolve_fact", "check-in time ← reservation " + r.resourceId]],
          text: late
            ? L({
                en: "No problem at all: self check-in works at any hour. Your stay page guides you door by door.",
                de: "Kein Problem: Der Self Check-in funktioniert zu jeder Uhrzeit. Ihre Seite führt Sie Tür für Tür.",
                it: "Nessun problema! Il self check-in funziona a qualsiasi ora (24 ore su 24). La vostra pagina del soggiorno vi guida passo dopo passo.",
                fr: "Aucun problème : le self check-in fonctionne à toute heure (24h/24). Votre page de séjour vous guide étape par étape.",
                es: "Sin problema: el self check-in funciona a cualquier hora (24h). Su página de estancia le guía paso a paso."
              }, lang)
            : L({
                en: "Check-in is from " + window.FDData.fmtTime(r.checkInTime, "en") + ", and self check-in works at any hour after that. Your page guides you door by door.",
                de: "Check-in ist ab " + r.checkInTime + " Uhr möglich, mit Self Check-in zu jeder Uhrzeit danach. Ihre Seite führt Sie Tür für Tür.",
                it: "Il check-in è a partire dalle " + r.checkInTime + ", con self check-in a qualsiasi ora successiva. La vostra pagina vi guida passo dopo passo.",
                fr: "Le check-in est possible à partir de " + r.checkInTime + ", avec self check-in à toute heure ensuite. Votre page vous guide porte par porte.",
                es: "El check-in es a partir de las " + r.checkInTime + ", con self check-in a cualquier hora después. Su página le guía paso a paso."
              }, lang)
        });
      }
    }

    // 4c. Late check-out
    if (hasCheckout) {
      parts.push(buildCheckoutReply(ctx, win, lang, later));
    }

    // 4d. Broken appliance vs Equipment status (handle compound like "broken washer AND want high chair"!)
    if (hasBroken && !hasWifi) {
      parts.push(buildBrokenReply(rawText, tn, ctx, lang, later));
      // If the guest ALSO asked for an on-demand item in the same message (e.g. FR broken washer + high chair!)
      var extraOnDemand = eqAll.filter(function (item) {
        return item.key === "high chair" || item.key === "cot" || item.key === "heater" || item.key === "dog bowl";
      });
      if (extraOnDemand.length) {
        parts.push(buildEquipmentReply(extraOnDemand, tn, ctx, lang, later));
      }
    } else if (eqAll.length) {
      // If guest asks "where is [equipment]?" and it has a location, still works cleanly via buildEquipmentReply!
      parts.push(buildEquipmentReply(eqAll, tn, ctx, lang, later));
    }

    // 4e. Luggage storage (composable with Wi-Fi, etc., without triggering late check-out!)
    if (hasLuggage) {
      var knLug = ctx.knowledge.find(function (x) { return /luggage|house manual/i.test(x.latestRevision.title); });
      parts.push({
        final: true,
        calls: [["search_knowledge", (knLug ? knLug.resourceId + " · \"" + knLug.latestRevision.title + "\"" : ctx.city.resourceId + " · luggage storage")]],
        text: locLuggage(ctx, lang)
      });
    }

    // 4f. Trash / bins
    if (hasTrash) {
      parts.push(buildTrashReply(ctx, lang));
    }

    // 4g. Pets & dog amenities
    if (hasPets && !hasEarlyCheckin) {
      parts.push(buildPetsReply(tn, ctx, lang, later));
    }

    if (parts.length) {
      return finalizeReply(mergeReplies(parts), lang, later);
    }

    // ==== TIER 5: Specific Single-Intent Lookups ====

    // 5a. "Where is ...?" for garage remote or router
    if (RX.where.test(tn)) {
      if (RX.remote.test(tn) && hasGarage) {
        var gn = (state && state.garageNote) || ctx.garage;
        if (gn) {
          return finalizeReply({
            final: true,
            calls: [["resolve_fact", "garage remote ← " + (state && state.garageNote ? "live placement today" : "check-in message")]],
            text: gn
          }, lang, later);
        }
      }
      if (RX.router.test(tn)) {
        return finalizeReply({
          final: true,
          calls: [["resolve_fact", "router ← unit wifi details"]],
          text: L({
            en: "The router is " + locPlace(ctx.facts.wifi.router, "en") + ".",
            de: "Der Router steht " + locPlace(ctx.facts.wifi.router, "de") + ".",
            it: "Il router si trova " + locPlace(ctx.facts.wifi.router, "it") + ".",
            fr: "Le routeur se trouve " + locPlace(ctx.facts.wifi.router, "fr") + ".",
            es: "El router está " + locPlace(ctx.facts.wifi.router, "es") + "."
          }, lang)
        }, lang, later);
      }
    }

    // 5b. Address / directions
    if (RX.address.test(tn)) {
      return finalizeReply({
        final: true,
        calls: [["resolve_fact", "address ← " + ctx.property.resourceId]],
        text: L({
          en: "The address is " + ctx.address.fullAddress + ". " + ctx.unit.profile.locationInBuilding + ".",
          de: "Die Adresse lautet " + ctx.address.fullAddress + ". " + ctx.unit.profile.locationInBuilding + ".",
          it: "L'indirizzo dell'appartamento è " + ctx.address.fullAddress + ".",
          fr: "L'adresse de l'appartement est " + ctx.address.fullAddress + ".",
          es: "La dirección del apartamento es " + ctx.address.fullAddress + "."
        }, lang)
      }, lang, later);
    }

    // 5c. Parking (general)
    if (RX.parking.test(tn) || (RX.remote.test(tn) && hasGarage)) {
      var note = (state && state.garageNote) || ctx.garage;
      if (hasGarage && note) {
        return finalizeReply({
          final: true,
          calls: [["resolve_fact", "parking ← reservation extra"]],
          text: note
        }, lang, later);
      }
      var pLoc = locParking(ctx, lang);
      if (pLoc) {
        return finalizeReply({
          final: true,
          calls: [["resolve_fact", "parking ← property access info"]],
          text: pLoc
        }, lang, later);
      }
      return finalizeReply({
        nx: L({
          en: "Answer by " + later,
          de: "Antwort bis " + later + " Uhr",
          it: "Risposta entro le " + later,
          fr: "Réponse d'ici " + later,
          es: "Respuesta antes de las " + later
        }, lang),
        calls: [["knowledge_gap", "No parking data for " + ctx.property.resourceId + " · task: add the nearest public garage"]],
        text: L({
          en: "I don't have verified parking info for this building yet. I'll send you the nearest public garage with prices by " + later + ".",
          de: "Dazu habe ich für dieses Haus noch keine geprüften Infos. Ich schicke Ihnen bis " + later + " Uhr die nächste Garage mit Preisen.",
          it: "Non abbiamo ancora informazioni verificate sul parcheggio per questo edificio. Le invierò il garage più vicino con i prezzi entro le " + later + ".",
          fr: "Je n'ai pas encore d'informations vérifiées sur le parking pour cet immeuble. Je vous envoie le garage le plus proche avec les tarifs d'ici " + later + ".",
          es: "Aún no tengo información verificada de aparcamiento para este edificio. Le enviaré el garaje más cercano con precios antes de las " + later + "."
        }, lang)
      }, lang, later);
    }

    // 5d. Routine departure / express cleaning inquiry
    if (RX.cleaning.test(tn)) {
      var dc = ctx.departureCleaning;
      var when = dc ? window.FDData.fmtDate(dc.scheduledDate, lang === "de" ? "de" : "en") + " · " + window.FDData.fmtTime(dc.scheduledTime, lang === "de" ? "de" : "en") : null;
      return finalizeReply({
        final: true,
        calls: [["get_unit_timeline", "Departure cleaning " + (dc ? dc.scheduledDate + " " + dc.scheduledTime + " · " + dc.assignees.join(", ") : "none planned")]],
        text: L({
          en: (when ? "The departure cleaning is scheduled after your check-out (" + when + "). " : "") + "You can book an express cleaning during your stay under Upgrade on your page.",
          de: (when ? "Die Reinigung kommt nach Ihrem Check-out (" + when + "). " : "") + "Eine Zwischenreinigung können Sie auf Ihrer Seite unter Extras buchen.",
          it: (when ? "La pulizia finale è prevista dopo il check-out (" + when + "). " : "") + "Può prenotare una pulizia extra durante il soggiorno dalla sua pagina.",
          fr: (when ? "Le ménage de départ est prévu après votre check-out (" + when + "). " : "") + "Vous pouvez réserver un ménage intermédiaire depuis votre page.",
          es: (when ? "La limpieza de salida está programada después de su check-out (" + when + "). " : "") + "Puede reservar una limpieza extra durante su estancia desde su página."
        }, lang)
      }, lang, later);
    }

    // 5e. Pharmacy on duty
    if (RX.pharmacy.test(tn)) {
      var knPh = ctx.knowledge.find(function (x) { return /sunday|sonntag/i.test(x.latestRevision.title); });
      return finalizeReply({
        nx: L({
          en: "The nearest open pharmacy by " + plus(state, 10),
          de: "Die nächste offene Apotheke bis " + plus(state, 10) + " Uhr",
          it: "La farmacia di turno più vicina entro le " + plus(state, 10),
          fr: "La pharmacie de garde la plus proche d'ici " + plus(state, 10),
          es: "La farmacia de guardia más cercana antes de las " + plus(state, 10)
        }, lang),
        calls: [
          ["search_knowledge", (knPh ? knPh.resourceId : ctx.city.resourceId) + " · pharmacy on duty · internal notes removed"],
          ["lookup", "Emergency pharmacy on duty near " + ctx.address.zipCode]
        ],
        text: locPharmacy(ctx, lang, plus(state, 10))
      }, lang, later);
    }

    // 5f. Sunday shops / supermarkets (localized — never dump raw German to EN guests!)
    if (RX.shops.test(tn)) {
      var knSh = ctx.knowledge.find(function (x) { return /sunday|sonntag/i.test(x.latestRevision.title); });
      return finalizeReply({
        final: true,
        calls: [["search_knowledge", (knSh ? knSh.resourceId : ctx.city.resourceId) + " · Sunday shops · internal notes removed"]],
        text: locSundayShops(ctx, lang)
      }, lang, later);
    }

    // 5g. Airport
    if (RX.airport.test(tn)) {
      var ap = (ctx.city.nearby || []).find(function (n) { return n.type === "airport"; });
      if (ap) {
        return finalizeReply({
          final: true,
          calls: [["resolve_fact", "airport ← city " + ctx.city.resourceId]],
          text: ap.title + ": " + ap.description
        }, lang, later);
      }
    }

    // 5h. Human handover
    if (RX.human.test(tn)) {
      return finalizeReply({
        nx: L({
          en: "Lena writes by " + later,
          de: "Lena schreibt bis " + later + " Uhr",
          it: "Una collega risponde entro le " + later,
          fr: "Notre collègue vous répond d'ici " + later,
          es: "Nuestra compañera le responde antes de las " + later
        }, lang),
        calls: [["handover_to_human", "Guest Communication · brief written · reply due " + later]],
        text: L({
          en: "Of course. Lena from our guest team is taking over and will get back to you by " + later + ". She has read everything, so you don't need to repeat anything.",
          de: "Gern. Lena aus unserem Gäste-Team übernimmt und meldet sich bis " + later + " Uhr. Sie hat alles gelesen, Sie müssen nichts wiederholen.",
          it: "Certamente. Una collega del nostro team la contatterà entro le " + later + "; ha già letto tutto, quindi non deve ripetere nulla.",
          fr: "Bien sûr. Une collègue de notre équipe prend le relais et vous répondra d'ici " + later + ". Elle a déjà tout lu, vous n'avez rien à répéter.",
          es: "Por supuesto. Una compañera de nuestro equipo toma el relevo y le responderá antes de las " + later + ". Ya ha leído todo, no necesita repetir nada."
        }, lang)
      }, lang, later);
    }

    // 5i. Generic short report prompt (ONLY if guest hasn't described a specific problem!)
    if (RX.report.test(tn) && rawText.trim().length < 60) {
      return finalizeReply({
        nx: L({
          en: "Tell me, or send a photo",
          de: "Erzählen Sie es mir oder schicken Sie ein Foto",
          it: "Mi racconti o invii una foto",
          fr: "Expliquez-moi ou envoyez une photo",
          es: "Cuénteme o envíe una foto"
        }, lang),
        calls: [["clarify", "Guest wants to report an issue · asked for details"]],
        text: L({
          en: "What's wrong? Tell me in a sentence or send a photo, and I'll take it from there.",
          de: "Was ist passiert? Beschreiben Sie es in einem Satz oder schicken Sie ein Foto, dann kümmere ich mich darum.",
          it: "Cosa è successo? Me lo descriva brevemente o invii una foto e me ne occupo subito.",
          fr: "Que se passe-t-il ? Décrivez-le en une phrase ou envoyez une photo, et je m'en occupe.",
          es: "¿Qué ocurre? Cuénteme en una frase o envíe una foto y me encargo de ello."
        }, lang)
      }, lang, later);
    }

    // 5j. Standalone polite thanks (NEVER hijack "thank goodness..." or substantive questions!)
    if (RX.thanks.test(tn) && !/\bthank goodness\b/i.test(tn) && rawText.trim().length <= 45 && rawText.indexOf("?") < 0) {
      return finalizeReply({
        final: true,
        calls: [],
        text: L({
          en: "You're welcome! I'm here around the clock.",
          de: "Sehr gern! Ich bin rund um die Uhr hier.",
          it: "Prego! Siamo qui per voi 24 ore su 24.",
          fr: "Avec plaisir ! Nous sommes là pour vous 24h/24.",
          es: "¡De nada! Estamos aquí para ayudarle las 24 horas."
        }, lang)
      }, lang, later);
    }

    return null;
  }

  /* Nothing matched: ask, never guess, and offer a person with a time. */
  function fallback(text, ctx, state) {
    var lang = detectLang(text, ctx);
    var later = plus(state, 20);
    return finalizeReply({
      nx: L({
        en: "A colleague answers by " + later + " if you'd like",
        de: "Eine Kollegin antwortet bis " + later + " Uhr, wenn Sie möchten",
        it: "Una collega risponde entro le " + later + " se preferisce",
        fr: "Une collègue vous répond d'ici " + later + " si vous le souhaitez",
        es: "Una compañera responde antes de las " + later + " si lo prefiere"
      }, lang),
      calls: [["clarify", "Not sure what the guest means · asked, did not guess · brief ready for Guest Communication"]],
      text: L({
        en: "I want to get this right. Could you tell me a bit more, or send a photo? If you'd rather talk to a person, a colleague takes over by " + later + ".",
        de: "Ich möchte das richtig verstehen. Können Sie mir etwas mehr erzählen oder ein Foto schicken? Wenn Sie lieber mit einem Menschen sprechen, übernimmt eine Kollegin bis " + later + " Uhr.",
        it: "Voglio capire bene la sua richiesta. Può darmi qualche dettaglio in più o inviare una foto? Se preferisce parlare con una persona, una collega le risponderà entro le " + later + ".",
        fr: "Je veux bien comprendre votre demande. Pouvez-vous m'en dire un peu plus ou envoyer une photo ? Si vous préférez parler à une personne, une collègue prend le relais d'ici " + later + ".",
        es: "Quiero entender bien su consulta. ¿Puede darme un poco más de detalle o enviar una foto? Si prefiere hablar con una persona, una compañera le responderá antes de las " + later + "."
      }, lang)
    }, lang, later);
  }

  var PHOTO_LABEL = { boiler: { en: "a boiler display", de: "ein Heizungsdisplay" }, fritzbox: { en: "a router", de: "einen Router" } };

  /* The guest sent a photo, but not the one the step needs: say what we see, ask again. */
  function wrongPhoto(photo, step, ctx, state) {
    var lang = ctx && ctx.lang === "de" ? "de" : "en";
    var want = step.photoLabel || { en: "the right thing", de: "das Richtige" };
    var wantTxt = lang === "de" ? want.de : want.en;
    var seen = typeof photo === "string" && PHOTO_LABEL[photo] ? (lang === "de" ? PHOTO_LABEL[photo].de : PHOTO_LABEL[photo].en) : null;
    return {
      nx: L2("Warte auf ein Foto von " + wantTxt, "Waiting for a photo of " + wantTxt, lang),
      calls: [["vision", (seen ? "Photo shows " + PHOTO_LABEL[photo].en : "Uploaded photo, not recognised") + " · expected " + want.en + " · not used for a diagnosis"]],
      text: seen
        ? L2("Danke! Auf dem Foto sehe ich " + seen + ", nicht " + wantTxt + ". Können Sie mir ein Foto von " + wantTxt + " schicken?", "Thanks! This photo shows " + seen + ", not " + wantTxt + ". Could you send me a photo of " + wantTxt + "?", lang)
        : L2("Danke, ich habe das Foto zu Ihrem Fall gelegt. Darauf kann ich " + wantTxt + " noch nicht erkennen. Können Sie ein Foto aus der Nähe schicken?", "Thanks, I've added your photo to the case. I can't make out " + wantTxt + " in it yet. Could you send a close-up?", lang)
    };
  }

  /* A photo outside a photo step: attach it and give a next step. */
  function photoAck(photo, ctx, state) {
    var lang = ctx && ctx.lang === "de" ? "de" : "en";
    var later = plus(state, 15);
    return {
      nx: L2("Antwort bis " + later + " Uhr", "Answer by " + later, lang),
      calls: [["attach_photo", "Photo added to the conversation · Snap to Solve queue"]],
      text: L2("Danke für das Foto. Ich habe es zu Ihrem Fall gelegt, und eine Kollegin schaut es sich mit Ihnen an.", "Thanks for the photo. I've added it to your case, and a colleague will look at it with you.", lang)
    };
  }

  return { answer: answer, fallback: fallback, wrongPhoto: wrongPhoto, photoAck: photoAck };
})();
