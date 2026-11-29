/* Arbio Front Desk prototype · the "free question" brain
 * Answers anything the guest types outside the scripted scenario, straight from the data pack
 * through the truth layer. It stands in for the AI agent: same inputs (stay context, live
 * state), same output shape ({ text, nx, final, calls, apply }), so a real model can replace it later.
 *
 * Rules it keeps:
 *   - every answer either resolves the question (final) or names the next step and a time (nx, a string);
 *   - access details (wifi, codes) only inside the active stay window, never for past/cancelled/pre-check-in;
 *   - danger first, at any hour (112 DE / 122, 144, 112 AT), across EN/DE/IT/ES/FR/PL;
 *   - never guess, never blame guests or owners, ask or hand over instead.
 */
window.FDBrain = (function () {
  "use strict";

  var SUPPORTED = ["en", "de", "it", "es", "fr", "pl"];

  /* Unicode-safe word boundary helper so accented words (czuję, pleśń, palić, cassé, się, etc.) match cleanly. */
  function w(body, flags) {
    return new RegExp("(?<![\\p{L}\\p{N}_])(?:" + body + ")(?![\\p{L}\\p{N}_])", (flags || "i") + "u");
  }

  function normLang(code) {
    var c = String(code || "en").toLowerCase().slice(0, 2);
    return SUPPORTED.indexOf(c) >= 0 ? c : "en";
  }

  /* Score explicit message language using unambiguous stopwords & diacritics so English "die",
     Polish "wie", street names like "Lindenhofer Straße 38", and cognates ("gas", "person",
     "password", "wifi", "check-out") never trigger wrong-language replies. */
  var LANG_RX = {
    en: [
      w("the|are|was|were|we|our|my|your|can|could|would|should|what|where|when|how|why|please|hello|hi|help|need|want|have|has|not|working|broken|heating|hot water|boiler|door|network|apartment|flat|room|late|early|stay|longer|extend|refund|cancel|human|smoke|fire|cold|heater|luggage|dog|pet|towels|thanks|thank you|battery|backup|key|stuck|elevator|lift|ceiling|power|outage|mould|mold|bed ?bugs?|locked|inside|outside|speak|talk|someone|anyone|with|from|this|that|there|here|today|tonight|tomorrow", "gi")
    ],
    de: [
      w("ich|wir|uns|unser\\p{L}*|bitte|danke|können|kann|gibt|hallo|guten|haben|nicht|heute|morgen|wohnung|heizung\\p{L}*|warmwasser|tür\\p{L}*|schlüssel\\p{L}*|wlan|passwort|netzwerk|auschecken|einchecken|stornier\\p{L}*|haustier\\p{L}*|hunde?|katzen?|rauchmelder|aufzug|fahrstuhl|stromausfall|gasgeruch|feuer|brennt|rauch|hilfe|später|früher|bleiben|uhr|wo|wann|warum|mein\\p{L}*|ihr\\p{L}*|möchte|brauche|funktioniert|kaputt|kalt|verlänger\\p{L}*|stockbett|etagenbett|erstattung|mensch\\p{L}*|mitarbeiter\\p{L}*|sprechen|schimmel|bettwanzen|waschmaschine|gepäck|parkplatz|apotheke|es|nach|riecht|mit|einer|einem|stecke|steckt|fest|wasser|decke|läuft|wohnzimmer|wasserschaden|rohrbruch|notfall|ausgesperrt|drinnen|eingeschlossen|müssen|kommen", "gi")
    ],
    it: [
      w("ciao|buongiorno|buonasera|grazie|per favore|abbiamo|siamo|possiamo|vorrei|avete|lettino|culla|seggiolone|parcheggio|riscaldamento|acqua calda|fuoco|fumo|aiuto|emergenza|operatore|ritardo|notte|appartamento|chiave|chiavi|porta|funziona|non|sono|arrivo|arriviamo|qual|quale|dove|quando|posso|rimborso|freddo|bimba|bambino|cancellare|lavatrice|muffa|cimici|codice|ascensore|corrente|più|tardi|domani|mia|moglie|il|gli|nel|nella|della|sul|sulla|rilevatore|cucina|prenotazione|fare|che|cane|fa|bip", "gi"),
      /[àìòù]/giu
    ],
    es: [
      w("hola|gracias|por favor|tenemos|somos|podemos|quiero|queremos|tienen|lavadora|calefacción|agua caliente|fuego|humo|ayuda|emergencia|reembolso|puerta|código|llave|llaves|funciona|apartamento|estacionamiento|aparcamiento|perro|mascota|cuna|trona|llegamos|retraso|noche|frío|cancelar|donde|dónde|cuál|cuando|cuándo|hay|moho|chinches|ascensor|electricidad|estamos|fuera|hacer|hasta|salir|más|tarde|mañana|el|los|las|está|están|pita|cocina|ll[aá]m(?:en|e)me", "gi"),
      /[¿¡ñ]/giu
    ],
    fr: [
      w("bonjour|bonsoir|merci|s'il vous plaît|nous|notre|votre|pouvons|voudrais|avez|chauffage|eau chaude|feu|fumée|aide|urgence|remboursement|porte|clé|clés|fonctionne|marche|appartement|moisissure|punaises|piqûres|machine à laver|lave[- ]linge|chien|animal|lit bébé|chaise haute|retard|nuit|froid|annuler|où|quand|comment|avec|dans|pour|est-ce|fille|asthme|ascenseur|électricité|je|vous|le|les|est|sont|mon|ma|mes|pas|quelqu'un|appelez-moi|lit|cassé|détecteur|bippe|partir|plus|tard|départ|tardif|dehors|bloqué", "gi"),
      /[çêœé]/giu
    ],
    pl: [
      w("cześć|dzień dobry|dziękuję|proszę|mamy|jesteśmy|możemy|mogę|chcę|chcemy|ogrzewani\\p{L}*|ciepł\\p{L}*|wod\\p{L}*|pożar|dym|gaz|pomoc\\p{L}*|awari\\p{L}*|osob\\p{L}*|człowiek\\p{L}*|zwrot|drzwi\\p{L}*|kod|klucz\\p{L}*|działa|mieszkani\\p{L}*|pleśń|pluskw\\p{L}*|pralk\\p{L}*|pies|psem|łóżeczk\\p{L}*|krzesełk\\p{L}*|zimno|hasło|czy|ktoś|gdzie|kiedy|jakie|jest|nie ma|syn|córka|anulowa\\p{L}*|winda|prąd\\p{L}*|pali|się|czuję|przedłuż\\p{L}*|palić|żywą|zadzwonić|zadzwoń|stoimy|przed|czujnik|piszczy|wymeldować|później|kuchni|łazience|pokoju", "gi"),
      /[ąćęłńóśźż]/giu
    ]
  };

  function detectLang(text, ctx) {
    var s = String(text || "");
    var scores = { en: 0, de: 0, it: 0, es: 0, fr: 0, pl: 0 };
    SUPPORTED.forEach(function (code) {
      var list = LANG_RX[code];
      list.forEach(function (rx, idx) {
        var m = s.match(rx);
        if (m) scores[code] += m.length * (idx === 0 ? 2 : 1);
      });
    });
    var best = null, bestScore = 0, tied = false;
    SUPPORTED.forEach(function (code) {
      if (scores[code] > bestScore) { best = code; bestScore = scores[code]; tied = false; }
      else if (scores[code] === bestScore && bestScore > 0) { tied = true; }
    });
    var fallbackLang = normLang(ctx && ctx.lang);
    if (bestScore === 0) return fallbackLang;
    if (tied && scores[fallbackLang] === bestScore) return fallbackLang;
    return best;
  }

  function T(lang, map) {
    return map[lang] != null ? map[lang] : map.en;
  }
  function plus(state, m) {
    return window.FDEngine ? window.FDEngine.plusMinutes(state ? state.clock.time : "10:00", m) : "10:20";
  }

  var DETECTOR_NOUN_RX = w("smoke\\s*(?:detector|alarm)s?|rauchmelder|feuermelder|rilevatore\\s+di\\s+fumo|detector\\s+de\\s+humo|détecteur\\s+de\\s+fumée|czujnik\\s+dymu", "gi");

  var RX = {
    detector: w("smoke ?(?:detector|alarm)s?|rauchmelder|feuermelder|rilevatore di fumo|detector de humo|détecteur de fumée|czujnik dymu|piept|piepen|piepst|beeps?|beeping|chirp(?:s|ing)?|fa bip|pita|bippe|piszczy"),
    realFire: new RegExp(
      "(?<![\\p{L}\\p{N}_])(?:fire|feuer|brennt|burning|flames?|flammen|fuoco|fumo|fuego|humo|feu|fumée|pożar|dym|rauch|pali\\s+się|incendie|incendio)(?![\\p{L}\\p{N}_])|" +
      "(?:see|smell(?:s|ing)?|riechen?|riecht|czuję|sent|hay|c'è|there is|there's|es ist|coming).{0,28}(?<![\\p{L}\\p{N}_])(?:smoke|rauch|burning|fumo|humo|fumée|dym)(?![\\p{L}\\p{N}_])",
      "iu"
    ),
    gas: /gasgeruch|gas ?leak|(?<![\p{L}\p{N}_])gas(?![\p{L}\p{N}_])(?!\s*(?:boiler|heater|heating|therme|stove|oven|hob|cooker))|(?<![\p{L}\p{N}_])gaz(?![\p{L}\p{N}_])|smell(?:s|ing)?\s+(?:of\s+)?gas|riecht\s+nach\s+gas|sent\s+le\s+gaz|czuję\s+gaz|odore\s+di\s+gas|olor\s+a\s+gas/iu,
    elevator: /(?:stuck|trapped|locked|steck(?:e|t|en)?|fest(?:sitz\p{L}*)?|eingesperrt|bloccato|atrapado|coincé|utkn\p{L}*).{0,35}(?:elevator|lift|aufzug|fahrstuhl|ascensore|ascensor|ascenseur|winda)|(?:elevator|lift|aufzug|fahrstuhl|ascensore|ascensor|ascenseur|winda).{0,35}(?:stuck|trapped|locked|steck(?:e|t|en)?|fest(?:sitz\p{L}*)?|eingesperrt|bloccato|atrapado|coincé|utkn\p{L}*)/iu,
    flood: /(?<![\p{L}\p{N}_])(?:flood(?:ing|ed)?|wasserschaden|rohrbruch|allagament\p{L}*|inundaci\p{L}*|inondation|zalani\p{L}*)(?![\p{L}\p{N}_])|(?:water|wasser|acqua|agua|eau|woda).{0,35}(?:ceiling|decke|pouring|flood|läuft|soffitto|techo|plafond|sufit)/iu,
    powerOutage: /(?<![\p{L}\p{N}_])(?:stromausfall|power ?(?:outage|cut)|blackout|interruzione di corrente|apagón|panne d'électricité|awaria prądu)(?![\p{L}\p{N}_])|(?:no|kein\p{L}*|nessun\p{L}*|sin|pas d'|brak)\s+(?:electricity|power|strom|corrente|electricidad|luz|électricité|prąd\p{L}*)/iu,
    danger: /(?<![\p{L}\p{N}_])(?:ambulance|krankenwagen|notfall|emergency|emergenza|emergencia|urgence|pomocy|locked in|eingesperrt|eingeschlossen|carbon monoxide|kohlenmonoxid|unconscious|bewusstlos)(?![\p{L}\p{N}_])|(?:child|toddler|baby|infant|kid|son|daughter|kind|kleinkind|sohn|tochter).{0,30}locked\s+inside|locked\s+inside.{0,30}(?:child|toddler|baby|alone|flat|apartment|room|wohnung)/iu,
    smoking: /(?<![\p{L}\p{N}_])(?:smoking|rauchen|zigarette\p{L}*|cigarettes?|vap(?:e|ing)|e-?zigarette|fumare|fumar|fumer|palić|palenie)(?![\p{L}\p{N}_])|(?:can|may|allowed to|darf man|kann man)\s+smoke|(?<![\p{L}\p{N}_])smoke\s+(?:inside|in the|on the|here|balcony)(?![\p{L}\p{N}_])/iu,
    // Strictly credential / Wi-Fi / key-pickup terms — NO bare door/porta/puerta/porte/drzwi!
    access: w("wi-?fi|wlan|internet|password|passwort|hasło|network|netzwerk|router|codes?|pin|türcode|zugangscode|zugangsdaten|door code|pickup code|keys?|schlüssel\\p{L}*|backup|key ?box|schlüsselbox|chiav\\p{L}*|código|llave\\p{L}*|clé\\p{L}*|klucz\\p{L}*|kod|codice"),
    backup: w("backup|ersatz\\p{L}*|spare key|key ?box|schlüsselbox"),
    code: w("codes?|pin|türcode|zugangscode|door code|pickup code|código|kod|codice"),
    lockoutDirect: /locked\s+(?:(?:my|our|him|her|them)sel(?:f|ves)|us|me)?\s*out|(?<![\p{L}\p{N}_])(?:ausgesperrt|estamos fuera|stoimy przed drzwiami|bloqué dehors|chiuso fuori)(?![\p{L}\p{N}_])|locked.{0,20}keys?|keys?\s+inside|schlüssel.{0,15}drinnen|can'?t\s+get\s+(?:back\s+)?in|cannot\s+get\s+(?:back\s+)?in|blinks?\s+red|blinkt\s+rot|nie\s+możemy\s+wejść/iu,
    lockoutTarget: w("codes?|türcode|door code|código|kod|codice|keypad|locks?|schloss|keys?|schlüssel\\p{L}*|chiav\\p{L}*|llave\\p{L}*|clé\\p{L}*|klucz\\p{L}*|door|doors|tür|porta|puerta|porte|drzwi"),
    lockoutFail: /not (?:working|work|opening)|doesn'?t (?:work|open)|does not (?:work|open)|isn'?t working|won'?t open|geht nicht|funktioniert nicht|öffnet nicht|no funciona|no abre|ne marche pas|ne fonctionne pas|non funziona|non si apre|nie działa|nie otwiera/iu,
    wifi: w("wi-?fi|wlan|internet|password|passwort|hasło|network|netzwerk"),
    netProblem: /(?<![\p{L}\p{N}_])(?:down|slow|langsam|offline|drops?|dropping|ausgefallen|lento|lent|wolny)(?![\p{L}\p{N}_])|not (?:working|work)|doesn'?t work|isn'?t working|no internet|kein internet|geht nicht|funktioniert nicht|non funziona|no funciona|ne marche pas|pas d'internet|nie działa|brak internetu/iu,
    altApt: w("another (?:apartment|flat)|other (?:apartment|flat)|alternative (?:apartment|flat)|andere wohnung|move (?:us )?to"),
    where: w("where(?:'?s| is| are| do i find| can i find)?|wo (?:ist|sind|finde)|dove (?:si trova|è|sono)|dónde (?:está|están)|où (?:est|sont|trouver)|gdzie (?:jest|są)|find"),
    remote: w("remote|fernbedienung|garage ?remote|toröffner|telecomando|mando|télécommande|pilot"),
    fuse: w("fuse|fuses|fuse ?box|sicherung(?:en|skasten)?|quadro elettrico|fusibles|bezpiecznik\\p{L}*"),
    router: w("router"),
    address: /(?<![\p{L}\p{N}_])(?:address|adresse|indirizzo|dirección|adres)(?![\p{L}\p{N}_])|how do (?:i|we) get (?:there|to)|wie komm(?:e|en) (?:ich|wir)|where is (?:the (?:apartment|flat|building|house)|.{0,30}(?:straße|strasse|gasse|street|bogen))|wo ist (?:die wohnung|.{0,30}(?:straße|strasse|gasse|bogen))/iu,
    refund: /(?<![\p{L}\p{N}_])(?:refund\p{L}*|erstattung|money back|geld zurück|compensation|entschädigung|gutschrift|rimborso|reembolso|remboursement|rembourser|zwrot)(?![\p{L}\p{N}_])|40\s*%/iu,
    cancel: w("stornier\\p{L}*|cancel\\p{L}*|annul\\p{L}*|cancellar\\p{L}*|anulowa\\p{L}*"),
    mould: w("mould|mold|schimmel|moisissure|muffa|moho|pleśń|asthma|asthme"),
    pests: /(?<![\p{L}\p{N}_])(?:bed ?bugs?|bettwanzen|wanzen|punaises?(?: de lit)?|piqûres|bites?|bisse|cimici|chinches|pluskw\p{L}*)(?![\p{L}\p{N}_])|bugs? in the bed/iu,
    heating: /(?<![\p{L}\p{N}_])(?:heat(?:ing)?|hot water|boiler|radiator\p{L}*|therme|heizung\p{L}*|warmwasser|warmes wasser|freezing|f\.?28|riscaldamento|acqua calda|calefacción|agua caliente|chauffage|eau chaude|ogrzewani\p{L}*|ciepł\p{L}* wod\p{L}*|zimno|piec)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])15\s*(?:degrees|grad|°)/iu,
    resetBoiler: w("reset|neustart|neu starten|zurücksetzen"),
    hotel: w("hotel|book us a hotel|warm place|relocat\\p{L}*|umziehen"),
    extension: w("extend\\p{L}*|extension|extra night\\p{L}*|one more (?:week|night|day)|another (?:week|night|day)|stay longer|verlänger\\p{L}*|noch eine (?:woche|nacht)|prolung\\p{L}*|estend\\p{L}*|alargar|prolonger|przedłuż\\p{L}*"),
    sameDayCheckout: /check[- ]?out|auschecken|abreise\p{L}*|leave later|stay until|bis \d{1,2}(?::\d{2})?\s*uhr|später (?:gehen|auschecken|abreisen)|late check|check[- ]?out più tardi|salir más tarde|partir plus tard|départ tardif|wymeldować się później/iu,
    checkin: /check[- ]?in|einchecken|(?<![\p{L}\p{N}_])arriv\p{L}*|ankunft|anreise|ankommen|(?<![\p{L}\p{N}_])lleg\p{L}*|przyjazd|zameldow\p{L}*|come earlier|früher (?:kommen|rein|einchecken)/iu,
    lateArrival: w("late|delay(?:ed)?|später|verspät\\p{L}*|night|nacht|ritardo|notte|l'una|retraso|noche|retard|nuit|opóźni\\p{L}*|w nocy"),
    broken: /(?<![\p{L}\p{N}_])(?:broken|kaputt|defekt|defective|rotto|roto|cassé|zepsut\p{L}*)(?![\p{L}\p{N}_])|not working|doesn'?t work|does not work|isn'?t working|funktioniert nicht|geht nicht|non funziona|no funciona|ne marche pas|nie działa/iu,
    pets: w("pets?|dogs?|cats?|hunde?|katzen?|haustier\\p{L}*|cane|cani|perro\\p{L}*|mascota\\p{L}*|chien\\p{L}*|animaux|pies|psem|zwierzęt\\p{L}*"),
    petPolicyCue: w("allow\\p{L}*|erlaubt|darf|kann|mitbringen|fee|gebühr\\p{L}*|cost\\p{L}*|kostet|wie hoch|policy|regel\\p{L}*|bring|porta|haustier\\p{L}*|pets?|booking|listing|anfrage|stornier\\p{L}*|cancel\\p{L}*|permesso|permitido|autorisé|dozwolon\\p{L}*"),
    bunk: /(?<![\p{L}\p{N}_])(?:bunk ?bed|top bunk|stockbett|etagenbett|hochbett)(?![\p{L}\p{N}_])|oben.{0,18}schlafen/iu,
    parking: w("park|parking|parken|parkplatz|garage|cars?|autos?|parcheggio|aparcamiento|estacionamiento|stationnement"),
    trash: /(?<![\p{L}\p{N}_])(?:trash|garbage|rubbish|bins|müll|abfall|mülltonnen?|spazzatura|basura|poubelle|śmieci)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:the|a|rubbish|trash|recycling) bin(?![\p{L}\p{N}_])/iu,
    cleaning: w("cleaning|cleaner|housekeeping|reinigung|putz\\p{L}*|sauber machen|pulizia|limpieza|ménage|sprzątani\\p{L}*"),
    dirty: /(?<![\p{L}\p{N}_])(?:dirty|filthy|stains?|schmutzig|dreckig|flecken?|sporco|sucio|sale|brudn\p{L}*)(?![\p{L}\p{N}_])|not clean|nicht sauber/iu,
    luggage: w("luggage|bags?|suitcases?|gepäck|koffer|bagagli|equipaje|bagages|bagaż\\p{L}*"),
    pharmacy: w("pharmac(?:y|ies)|apotheken?|drugstore|chemist|medicine|medikament\\p{L}*|farmacia|pharmacie|apteka"),
    shops: w("sunday|sonntag|shops?|supermarkets?|supermarkt|groceries|einkaufen|späti|supermercato|supermercado|supermarché|sklep"),
    airport: w("airport|flughafen|aeroporto|aeropuerto|aéroport|lotnisko"),
    human: /(?<![\p{L}\p{N}_])(?:talk to a person|real person|human|mensch\p{L}*|mitarbeiter(?:in)?|mit einer person|mit einem menschen|speak to someone|agent|operatore|parlare con una persona|hablar con una persona|parler (?:à|avec) (?:quelqu'un|une personne)|rozmawiać z (?:\p{L}+\s+)?osobą)(?![\p{L}\p{N}_])|call me|rufen sie (?:mich )?an|chiamatemi|ll[aá]m(?:en|e)me|appelez-moi|zadzwonić|zadzwoń|(?<![\p{L}\p{N}_])(?:person|persona)(?![\p{L}\p{N}_])/iu,
    thanks: /^\s*(?:ok(?:ay)?[,.!]?\s*)?(?:many\s+|vielen\s+|mille\s+|muchas\s+)?(?:thanks?(?:\s+a\s+lot)?|thank\s+you(?:\s+very\s+much)?|danke(?:\s+schön|\s+sehr)?|merci(?:\s+beaucoup)?|grazie(?:\s+mille)?|gracias|dziękuję(?:\s+bardzo)?)[!.\s]*$/iu,
    report: w("report|melden|segnalare|reportar|signaler|zgłosić")
  };

  // Longest and most specific names first, so "high chair" is never read as "hair".
  var EQUIP = [
    [w("high ?chairs?|hochstuhl|seggiolone|trona|chaise haute|krzesełk\\p{L}*"), "high chair"],
    [w("hair ?dryers?|hairdryer|f[öo]hn|asciugacapelli|secador|sèche-cheveux|suszarka do włosów"), "hair dryer"],
    [w("(?:travel |baby )?cots?|cribs?|babybett|reisebett|lettino(?: da campeggio)?|culla|cuna|lit (?:bébé|parapluie)|łóżeczk\\p{L}*"), "cot"],
    [w("washing machines?|washers?|waschmaschine|lavadora|lavatrice|lave[- ]linge|machine à laver|pralk\\p{L}*"), "washing machine"],
    [w("dishwashers?|spülmaschine|geschirrspüler|lavastoviglie|lavavajillas|lave-vaisselle|zmywark\\p{L}*"), "dishwasher"],
    [w("dryers?|trockner|asciugatrice|secadora|sèche-linge|suszark\\p{L}*"), "dryer"],
    [w("coffee|nespresso|kaffee(?:maschine)?|caffè|café|kaw\\p{L}*"), "nespresso"],
    [w("(?:electric )?heaters?|heizlüfter|heizgerät|stufa|calefactor|radiateur|grzejnik"), "heater"],
    [w("irons?|bügeleisen|ferro da stiro|plancha|fer à repasser|żelazko"), "iron"],
    [w("monitors?|bildschirm"), "monitor"],
    [w("desks?|schreibtisch|scrivania|escritorio|bureau|biurko"), "desk"],
    [w("air ?con(?:ditioning)?|klima(?:anlage)?|aria condizionata|aire acondicionado|climatisation|klimatyzacj\\p{L}*"), "air conditioning"],
    [w("dehumidifiers?|luftentfeuchter"), "dehumidifier"],
    [w("(?:bluetooth )?speakers?|lautsprecher"), "speaker"],
    [w("towels?|handtücher|asciugamani|toallas|serviettes|ręcznik\\p{L}*"), "towels"]
  ];

  function findEquipment(t, ctx) {
    for (var i = 0; i < EQUIP.length; i++) {
      if (EQUIP[i][0].test(t)) {
        var key = EQUIP[i][1];
        return { key: key, hits: ctx.facts.equipment.filter(function (e) { return e.name.toLowerCase().indexOf(key) >= 0; }) };
      }
    }
    return null;
  }

  // Knowledge entries are written for staff. Strip internal notes before a guest sees a line.
  function sanitize(line) {
    return line
      .replace(/\s*\((?=[^)]*\b(nicht|not|intern\w*|guests?|gäste\w*|don'?t|do not|staff)\b)[^)]*\)/gi, "")
      .replace(/,?\s*siehe\s+\S+\.(at|de|com|org)\S*/gi, "")
      .replace(/[#*]/g, "").replace(/^\s*-\s*/, "").trim();
  }
  function knowledgeLines(ctx, titleRx, lineRx, max) {
    var kn = ctx.knowledge.find(function (x) { return titleRx.test(x.latestRevision.title); });
    if (!kn) return null;
    var lines = kn.latestRevision.bodyMarkdown.split("\n").filter(function (l) { return lineRx.test(l); }).map(sanitize).filter(Boolean)
      .map(function (l) { return /[.!?]$/.test(l) ? l : l + "."; });
    return lines.length ? { kn: kn, text: lines.slice(0, max || 4).join(" ") } : null;
  }

  function isVienna(ctx) {
    return !!(ctx && ctx.city && /wien|vienna/i.test(ctx.city.city || ctx.city.name || ""));
  }

  function stayWindowBlocked(win, lang) {
    var calls0 = [["guardrail", "Stay window " + win.start + " → " + win.end + " · now " + win.phase + " · access details withheld"]];
    if (win.phase === "cancelled") {
      return {
        final: true,
        calls: calls0,
        text: T(lang, {
          de: "Diese Buchung wurde storniert, daher kann ich keine Zugangs- oder WLAN-Daten teilen.",
          en: "This reservation has been cancelled, so I can't share access codes or WiFi details.",
          it: "Questa prenotazione è stata cancellata, quindi non posso condividere codici di accesso o dati WiFi.",
          es: "Esta reserva ha sido cancelada, por lo que no puedo compartir códigos de acceso ni datos de WiFi.",
          fr: "Cette réservation a été annulée, je ne peux donc pas partager les codes d'accès ni le WiFi.",
          pl: "Ta rezerwacja została anulowana, więc nie mogę udostępnić kodów dostępu ani danych WiFi."
        })
      };
    }
    if (win.phase === "after") {
      return {
        final: true,
        calls: calls0,
        text: T(lang, {
          de: "Ihr Aufenthalt ist vorbei, deshalb kann ich keine Zugangs- oder WLAN-Daten mehr teilen. Kann ich sonst etwas für Sie tun?",
          en: "Your stay has ended, so I can't share access codes or WiFi details any more. Is there anything else I can help with?",
          it: "Il vostro soggiorno è terminato, quindi non posso più condividere i codici di accesso o il WiFi. Posso aiutarvi con qualcos'altro?",
          es: "Su estancia ha finalizado, así que ya no puedo compartir los códigos de acceso ni el WiFi. ¿Puedo ayudarle con algo más?",
          fr: "Votre séjour est terminé, je ne peux donc plus partager les codes d'accès ni le WiFi. Puis-je vous aider autrement ?",
          pl: "Twój pobyt już się zakończył, więc nie mogę już udostępnić kodów dostępu ani hasła WiFi. Czy mogę pomóc w czymś jeszcze?"
        })
      };
    }
    var from = window.FDData ? window.FDData.fmtTime(win.start.slice(11, 16), lang === "de" ? "de" : "en") : win.start.slice(11, 16);
    var fromDate = window.FDData ? window.FDData.fmtDate(win.start.slice(0, 10), lang === "de" ? "de" : "en") : win.start.slice(0, 10);
    return {
      final: true,
      calls: calls0,
      text: T(lang, {
        de: "Ihre Zugangs- und WLAN-Daten erscheinen auf Ihrer Seite, sobald Ihr Check-in beginnt (" + fromDate + " ab " + from + "). Wenn die Wohnung früher fertig ist, sage ich Ihnen sofort Bescheid.",
        en: "Your access codes and WiFi details appear on your page when your check-in starts (" + fromDate + " from " + from + "). If the flat is ready earlier, I'll tell you straight away.",
        it: "I codici di accesso e i dati WiFi appariranno sulla vostra pagina all'inizio del check-in (" + fromDate + " dalle " + from + "). Se l'appartamento è pronto prima, vi avvisiamo subito.",
        es: "Sus códigos de acceso y los datos del WiFi aparecerán en su página cuando comience el check-in (" + fromDate + " desde las " + from + "). Si el apartamento está listo antes, se lo avisaremos de inmediato.",
        fr: "Vos codes d'accès et les identifiants WiFi apparaîtront sur votre page dès le début du check-in (" + fromDate + " à partir de " + from + "). Si l'appartement est prêt plus tôt, nous vous préviendrons aussitôt.",
        pl: "Twoje kody dostępu oraz dane WiFi pojawią się na stronie w momencie rozpoczęcia zameldowania (" + fromDate + " od " + from + "). Jeśli mieszkanie będzie gotowe wcześniej, od razu damy znać."
      })
    };
  }

  function nxLabel(lang, later) {
    return T(lang, {
      de: "Antwort bis " + later,
      en: "Answer by " + later,
      it: "Risposta entro le " + later,
      es: "Respuesta antes de las " + later,
      fr: "Réponse d'ici " + later,
      pl: "Odpowiedź do " + later
    });
  }

  function describeCheckin(ctx, lang, late, later) {
    if (ctx.isKiosk || ctx.pickupCode || ctx.smartLockCompatible === false) {
      return {
        nx: nxLabel(lang, later),
        calls: [["resolve_fact", "kiosk key handover ← " + ctx.unit.resourceId + " · Trafik Mon–Sat 06:00–19:00, Sun closed"]],
        text: T(lang, {
          de: "Für diese Wohnung holen Sie den Schlüssel im Trafik-Kiosk (Ecke Stadtbahngasse / Felberstraße, Mo–Sa 06:00–19:00 Uhr, sonntags geschlossen) mit Ihrem Abholcode ab. Bei später Anreise oder Ankunft am Sonntag organisieren wir vorab eine persönliche Schlüsselübergabe — ich kläre das mit unserem Team und melde mich bis " + later + " Uhr.",
          en: "For this apartment, keys are picked up at the Trafik kiosk (corner of Stadtbahngasse / Felberstraße, Mon–Sat 06:00–19:00, closed Sundays) using your pickup code. For late or Sunday arrivals, our team arranges a personal key handover in advance — I'm checking this now and will confirm by " + later + ".",
          it: "Per questo appartamento le chiavi si ritirano al chiosco Trafik (lun–sab 06:00–19:00, domenica chiuso) con il codice di ritiro. Per arrivi tardivi o di domenica organizziamo una consegna personale — verifico con il team e vi aggiorno entro le " + later + ".",
          es: "Para este apartamento las llaves se recogen en el quiosco Trafik (lun–sáb 06:00–19:00, cerrado los domingos) con su código de recogida. Para llegadas tarde o en domingo organizamos entrega personal — confirmo con el equipo antes de las " + later + ".",
          fr: "Pour cet appartement, les clés se récupèrent au kiosque Trafik (lun–sam 06h00–19h00, fermé le dimanche) avec votre code de retrait. Pour une arrivée tardive ou un dimanche, nous organisons une remise en main propre — je confirme d'ici " + later + ".",
          pl: "Klucze do tego mieszkania odbiera się w kiosku Trafik (pon.–sob. 06:00–19:00, w niedziele zamknięte) za pomocą kodu odbioru. Przy późnym przyjeździe lub w niedzielę organizujemy osobiste przekazanie kluczy — potwierdzę to z zespołem do " + later + "."
        })
      };
    }
    var ciTime = window.FDData ? window.FDData.fmtTime(ctx.r.checkInTime, lang === "de" ? "de" : "en") : ctx.r.checkInTime;
    return {
      final: true,
      calls: [["resolve_fact", "check-in time ← reservation " + ctx.r.resourceId]],
      text: late
        ? T(lang, {
          de: "Kein Problem: Der Self Check-in funktioniert zu jeder Uhrzeit, auch spät in der Nacht. Ihre Seite führt Sie Tür für Tür.",
          en: "No problem at all: self check-in works at any hour, including late at night. Your page guides you door by door.",
          it: "Nessun problema: il self check-in funziona a qualsiasi ora, anche a tarda notte. La vostra pagina vi guiderà porta per porta.",
          es: "Ningún problema: el self check-in funciona a cualquier hora, incluso de madrugada. Su página le guiará puerta por puerta.",
          fr: "Aucun problème : le self check-in fonctionne à toute heure, même tard dans la nuit. Votre page vous guide porte par porte.",
          pl: "Żaden problem: samodzielne zameldowanie działa o każdej porze, również późno w nocy. Twoja strona poprowadzi Cię krok po kroku."
        })
        : T(lang, {
          de: "Check-in ist ab " + ctx.r.checkInTime + " Uhr möglich, mit Self Check-in zu jeder Uhrzeit danach. Ihre Seite führt Sie Tür für Tür.",
          en: "Check-in is from " + ciTime + ", and self check-in works at any hour after that. Your page guides you door by door.",
          it: "Il check-in è disponibile dalle " + ctx.r.checkInTime + ", con self check-in a qualsiasi ora successiva. La vostra pagina vi guiderà passo dopo passo.",
          es: "El check-in es a partir de las " + ctx.r.checkInTime + ", con self check-in a cualquier hora después. Su página le guiará puerta por puerta.",
          fr: "Le check-in est possible à partir de " + ctx.r.checkInTime + ", avec self check-in à toute heure ensuite. Votre page vous guide étape par étape.",
          pl: "Zameldowanie jest możliwe od " + ctx.r.checkInTime + ", z samodzielnym wejściem o każdej porze później. Twoja strona poprowadzi Cię krok po kroku."
        })
    };
  }

  function describeEquipment(eq, ctx, lang, later) {
    var calls = [["get_live_status", "equipment \"" + eq.key + "\" in " + ctx.unit.resourceId + " → " + (eq.hits.length ? eq.hits.map(function (e) { return e.status; }).join(", ") : "not in this flat")]];
    if (!eq.hits.length) {
      return {
        nx: nxLabel(lang, later),
        calls: calls,
        text: T(lang, {
          de: "Das gehört leider nicht zur Grundausstattung dieser Wohnung. Ich frage unser Team, ob wir es bereitstellen können, und melde mich bis " + later + " Uhr.",
          en: "This flat doesn't have one by default. I'm asking our team whether we can arrange one for you, and you'll have an answer by " + later + ".",
          it: "Questo articolo non è presente di serie nell'appartamento. Chiedo subito al nostro team se possiamo fornirvelo e vi rispondo entro le " + later + ".",
          es: "Este artículo no está disponible de serie en el apartamento. Pregunto a nuestro equipo si podemos llevarlo y le respondo antes de las " + later + ".",
          fr: "Cet équipement n'est pas présent par défaut dans l'appartement. Je demande à notre équipe si nous pouvons vous le fournir et je vous réponds d'ici " + later + ".",
          pl: "Tego wyposażenia nie ma standardowo w tym mieszkaniu. Pytam nasz zespół, czy możemy je dostarczyć — odpowiem do " + later + "."
        })
      };
    }
    var lines = eq.hits.map(function (e) {
      if (e.status !== "operational") {
        return T(lang, {
          de: e.name + " ist gerade außer Betrieb" + (e.note ? " (" + e.note + ")" : "") + ".",
          en: "The " + e.name.toLowerCase() + " is out of order right now" + (e.note ? " (" + e.note + ")" : "") + ".",
          it: "La " + e.name.toLowerCase() + " è attualmente fuori servizio" + (e.note ? " (" + e.note + ")" : "") + ".",
          es: "La " + e.name.toLowerCase() + " está fuera de servicio en este momento" + (e.note ? " (" + e.note + ")" : "") + ".",
          fr: "L'équipement (" + e.name.toLowerCase() + ") est actuellement hors service" + (e.note ? " (" + e.note + ")" : "") + ".",
          pl: "Urządzenie (" + e.name.toLowerCase() + ") jest obecnie niesprawne" + (e.note ? " (" + e.note + ")" : "") + "."
        });
      }
      return T(lang, {
        de: e.name + ": ja, funktioniert" + (e.location ? " (" + e.location + ")" : "") + ".",
        en: "Yes, there is a " + e.name.toLowerCase() + (e.location ? " (" + e.location.toLowerCase() + ")" : "") + ", and it works.",
        it: "Sì, c'è (" + e.name.toLowerCase() + (e.location ? ", " + e.location.toLowerCase() : "") + ") ed è funzionante.",
        es: "Sí, hay (" + e.name.toLowerCase() + (e.location ? ", " + e.location.toLowerCase() : "") + ") y funciona.",
        fr: "Oui, il y a (" + e.name.toLowerCase() + (e.location ? ", " + e.location.toLowerCase() : "") + ") et cela fonctionne.",
        pl: "Tak, jest (" + e.name.toLowerCase() + (e.location ? ", " + e.location.toLowerCase() : "") + ") i działa."
      });
    });
    var extra = eq.hits.some(function (e) { return e.status !== "operational" && /wash/i.test(e.name); })
      ? T(lang, {
        de: " Der nächste Waschsalon ist ganz in der Nähe, die Kosten übernehmen wir.",
        en: " The nearest laundromat is close by, and we'll cover the cost.",
        it: " La lavanderia a gettoni più vicina è a pochi passi e copriamo noi la spesa.",
        es: " La lavandería más cercana está a pocos metros y nosotros cubrimos el coste.",
        fr: " La laverie la plus proche est tout près et nous prenons les frais en charge.",
        pl: " Najbliższa pralnia jest tuż obok i pokryjemy jej koszt."
      })
      : "";
    return { final: true, calls: calls, text: lines.join(" ") + extra };
  }

  function describeParking(ctx, state, lang, later) {
    var r = ctx.r;
    var garage = (r.pricing && r.pricing.extras || []).some(function (e) { return /garage/i.test(e.name); });
    var note = (state && state.garageNote) || ctx.garage;
    var p = ctx.parking;
    if (garage && note) {
      return { final: true, calls: [["resolve_fact", "parking ← reservation extra"]], text: note };
    }
    if (p && p.instructions) {
      return { final: true, calls: [["resolve_fact", "parking ← property access info"]], text: p.instructions };
    }
    return {
      nx: nxLabel(lang, later),
      calls: [["knowledge_gap", "No parking data for " + ctx.property.resourceId + " · task: add the nearest public garage"]],
      text: T(lang, {
        de: "Für dieses Haus habe ich noch keine geprüften Park-Infos. Ich schicke Ihnen bis " + later + " Uhr das nächste Parkhaus mit Preisen.",
        en: "I don't have verified parking info for this building yet. I'll send you the nearest public garage with prices by " + later + ".",
        it: "Non abbiamo ancora informazioni verificate sul parcheggio per questo edificio. Vi invio il garage pubblico più vicino con le tariffe entro le " + later + ".",
        es: "Todavía no tengo información verificada de aparcamiento para este edificio. Le enviaré el garaje público más cercano con precios antes de las " + later + ".",
        fr: "Je n'ai pas encore d'informations vérifiées sur le stationnement pour cet immeuble. Je vous envoie le parking public le plus proche avec les tarifs d'ici " + later + ".",
        pl: "Nie mam jeszcze zweryfikowanych informacji o parkingu dla tego budynku. Do " + later + " wyślę najbliższy parking publiczny z cenami."
      })
    };
  }

  function answer(text, ctx, state) {
    if (!ctx) return null;
    var t = String(text || "").toLowerCase();
    var lang = detectLang(text, ctx);
    var g = lang === "de";
    var f = ctx.facts, r = ctx.r;
    var win = window.FDData.stayWindow(ctx, state);
    var later = plus(state, 20);
    var urgentBy = plus(state, 10);
    var vienna = isVienna(ctx);
    var emergNums = vienna ? "122, 144, 112" : "112";
    var fireNum = vienna ? "122 / 112" : "112";

    // 1. Safety first, at any hour. Strip smoke-detector compound nouns before checking active fire/smoke.
    var tNoDetector = t.replace(DETECTOR_NOUN_RX, " ");
    var hasFire = RX.realFire.test(tNoDetector);
    var hasGas = RX.gas.test(t);
    var hasElevator = RX.elevator.test(t);
    var hasFlood = RX.flood.test(t);
    var hasPower = RX.powerOutage.test(t);
    var hasDanger = RX.danger.test(t);

    if (RX.detector.test(t) && !hasFire && !hasGas) {
      return {
        nx: T(lang, {
          de: "Sagen Sie mir, welches von beiden",
          en: "Tell me which one it is",
          it: "Ditemi quale dei due",
          es: "Dígame cuál de los dos es",
          fr: "Dites-moi lequel des deux",
          pl: "Proszę napisać, który to sygnał"
        }),
        text: T(lang, {
          de: "Kurze Frage zuerst: Riechen Sie Rauch, oder ist es ein lauter Dauerton? Wenn ja, verlassen Sie bitte sofort die Wohnung und rufen Sie " + fireNum + " an. Wenn es nur alle 40 Sekunden kurz piept, ist der Melder am Ende seiner Lebensdauer, und ich sage Ihnen, wie Sie ihn abnehmen.",
          en: "Quick question first: do you smell smoke, or is it a loud continuous alarm? If so, please leave the flat immediately and call " + fireNum + ". If it's a short beep every 40 seconds or so, the detector has reached end of life, and I'll tell you how to take it down.",
          it: "Una domanda rapida prima di tutto: sentite odore di fumo o è un allarme continuo e forte? In tal caso uscite subito dall'appartamento e chiamate il " + emergNums + ". Se è un breve bip ogni 40 secondi, la batteria è esaurita e vi spiego come smontarlo.",
          es: "Primero una pregunta rápida: ¿huele a humo o es una alarma continua y fuerte? Si es así, salga del apartamento de inmediato y llame al " + emergNums + ". Si es un pitido corto cada 40 segundos, la batería está agotada y le indico cómo retirarlo.",
          fr: "Question rapide d'abord : sentez-vous de la fumée ou s'agit-il d'une alarme continue et forte ? Si oui, quittez l'appartement immédiatement et appelez le " + emergNums + ". S'il s'agit d'un bip court toutes les 40 secondes, le détecteur est en fin de vie et je vous explique comment le retirer.",
          pl: "Najpierw ważne pytanie: czy czujesz dym lub słyszysz głośny, ciągły alarm? Jeśli tak, natychmiast opuść mieszkanie i zadzwoń pod " + emergNums + ". Jeśli to tylko krótki sygnał co 40 sekund, czujnik wymaga wymiany baterii i wyjaśnię, jak go zdjąć."
        }),
        calls: [["triage", "Detector beeping · ask: smoke or continuous alarm? before anything else"]]
      };
    }

    if (hasFire || hasGas || hasElevator || hasFlood || hasPower || hasDanger) {
      var guidance = "";
      var tag = "Safety emergency";
      if (hasGas) {
        tag = "Gas odour / leak emergency";
        guidance = T(lang, {
          de: "Verlassen Sie die Wohnung sofort, schalten Sie kein Licht ein und nutzen Sie kein offenes Feuer. Rufen Sie von draußen sofort " + emergNums + " an. ",
          en: "Leave the apartment immediately, do not touch light switches or flames, and call " + emergNums + " from outside right now. ",
          it: "Uscite subito dall'appartamento, non toccate interruttori né fiamme e chiamate immediatamente il " + emergNums + " dall'esterno. ",
          es: "Salga del apartamento de inmediato, no toque interruptores ni use fuego y llame al " + emergNums + " desde el exterior ahora mismo. ",
          fr: "Quittez immédiatement l'appartement, ne touchez aucun interrupteur ni flamme et appelez le " + emergNums + " depuis l'extérieur tout de suite. ",
          pl: "Natychmiast opuść mieszkanie, nie włączaj światła ani ognia i zadzwoń z zewnątrz pod " + emergNums + ". "
        });
      } else if (hasFire) {
        tag = "Fire / smoke emergency";
        guidance = T(lang, {
          de: "Verlassen Sie sofort das Gebäude, schließen Sie die Tür hinter sich, nutzen Sie nicht den Aufzug und rufen Sie sofort " + emergNums + " an. ",
          en: "Leave the building immediately, close the door behind you, do not use the lift, and call " + emergNums + " right now. ",
          it: "Lasciate subito l'edificio, chiudete la porta dietro di voi, non usate l'ascensore e chiamate immediatamente il " + emergNums + ". ",
          es: "Salga del edificio de inmediato, cierre la puerta tras de usted, no use el ascensor y llame al " + emergNums + " ahora mismo. ",
          fr: "Quittez immédiatement l'immeuble, fermez la porte derrière vous, n'utilisez pas l'ascenseur et appelez le " + emergNums + " tout de suite. ",
          pl: "Natychmiast opuść budynek, zamknij za sobą drzwi, nie korzystaj z windy i zadzwoń pod " + emergNums + ". "
        });
      } else if (hasElevator) {
        tag = "Stuck in elevator emergency";
        guidance = T(lang, {
          de: "Bleiben Sie ruhig und drücken Sie sofort die Notruftaste im Aufzug. Wenn jemand Angst hat, sich unwohl fühlt oder niemand antwortet, rufen Sie sofort " + emergNums + " an. ",
          en: "Stay calm and press the emergency alarm button inside the lift immediately. If anyone feels unwell or there is no response, call " + emergNums + " right now. ",
          it: "Mantenete la calma e premete subito il pulsante di emergenza nell'ascensore. Se qualcuno non si sente bene o nessuno risponde, chiamate subito il " + emergNums + ". ",
          es: "Mantenga la calma y pulse de inmediato el botón de alarma dentro del ascensor. Si alguien se siente mal o no responden, llame al " + emergNums + " ahora mismo. ",
          fr: "Restez calme et appuyez immédiatement sur le bouton d'alarme dans l'ascenseur. Si quelqu'un ne se sent pas bien ou sans réponse, appelez le " + emergNums + " tout de suite. ",
          pl: "Zachowaj spokój i natychmiast naciśnij przycisk alarmowy w windzie. Jeśli ktoś źle się czuje lub nikt nie odpowiada, zadzwoń pod " + emergNums + ". "
        });
      } else if (hasFlood) {
        tag = "Water / ceiling flood emergency";
        guidance = T(lang, {
          de: "Halten Sie Abstand von Steckdosen und Lichtschaltern und bringen Sie Ihre Sachen aus dem Wasser. Bei Gefahr rufen Sie sofort " + emergNums + " an. ",
          en: "Stay clear of electrical outlets and switches and move your belongings out of the water. If there is any danger, call " + emergNums + " immediately. ",
          it: "State lontani da prese e interruttori e spostate i vostri effetti dall'acqua. In caso di pericolo chiamate subito il " + emergNums + ". ",
          es: "Manténgase alejado de enchufes e interruptores y aparte sus pertenencias del agua. Si hay peligro, llame al " + emergNums + " de inmediato. ",
          fr: "Éloignez-vous des prises et interrupteurs et mettez vos affaires à l'abri de l'eau. En cas de danger, appelez immédiatement le " + emergNums + ". ",
          pl: "Trzymaj się z dala od gniazdek i włączników oraz usuń rzeczy z wody. W razie zagrożenia zadzwoń natychmiast pod " + emergNums + ". "
        });
      } else if (hasPower) {
        tag = "Power outage";
        var fuseNote = (ctx.unit && ctx.unit.profile && ctx.unit.profile.technical && ctx.unit.profile.technical.electrical) ? " (" + ctx.unit.profile.technical.electrical + ")" : "";
        guidance = T(lang, {
          de: "Wenn jemand in Gefahr ist oder medizinische Geräte betroffen sind, rufen Sie sofort " + emergNums + " an. Prüfen Sie kurz, ob im Treppenhaus Licht brennt und schauen Sie nur bei sicherem Zugang nach dem Sicherungskasten" + fuseNote + ". ",
          en: "If anyone is in danger or relies on medical equipment, call " + emergNums + " immediately. Please check if the hallway has power and, only if safe, check the fuse box" + fuseNote + ". ",
          it: "Se qualcuno è in pericolo o usa apparecchi medici, chiamate subito il " + emergNums + ". Controllate se c'è luce sul pianerottolo e, solo se sicuro, il quadro elettrico" + fuseNote + ". ",
          es: "Si alguien corre peligro o depende de equipo médico, llame de inmediato al " + emergNums + ". Compruebe si hay luz en el pasillo y, solo si es seguro, revise el cuadro eléctrico" + fuseNote + ". ",
          fr: "Si quelqu'un est en danger ou dépend d'un appareil médical, appelez le " + emergNums + " immédiatement. Vérifiez s'il y a de la lumière dans le couloir et, uniquement si c'est sûr, le tableau électrique" + fuseNote + ". ",
          pl: "Jeśli ktoś jest w niebezpieczeństwie lub korzysta ze sprzętu medycznego, natychmiast zadzwoń pod " + emergNums + ". Sprawdź, czy na klatce jest światło i — tylko jeśli to bezpieczne — skrzynkę z bezpiecznikami" + fuseNote + ". "
        });
      } else {
        guidance = T(lang, {
          de: "Wenn jemand in Gefahr ist oder ein Kind allein eingeschlossen ist, rufen Sie bitte sofort " + emergNums + " an. ",
          en: "If anyone is in danger or a child is locked inside alone, please call " + emergNums + " right now. ",
          it: "Se qualcuno è in pericolo o un bambino è chiuso dentro da solo, chiamate immediatamente il " + emergNums + ". ",
          es: "Si alguien está en peligro o un niño se ha quedado encerrado solo, llame de inmediato al " + emergNums + ". ",
          fr: "Si quelqu'un est en danger ou si un enfant est enfermé seul, appelez immédiatement le " + emergNums + ". ",
          pl: "Jeśli ktoś jest w niebezpieczeństwie lub dziecko zostało zamknięte samo w środku, natychmiast zadzwoń pod " + emergNums + ". "
        });
      }
      var paging = T(lang, {
        de: "Ich alarmiere jetzt unsere Kollegin im Bereitschaftsdienst — sie ruft Sie innerhalb von 5 Minuten an.",
        en: "I'm paging our on-call colleague right now — they will call you within 5 minutes.",
        it: "Sto allertando ora la nostra collega di turno: vi richiamerà entro 5 minuti.",
        es: "Estoy avisando ahora mismo a nuestra compañera de guardia; le llamará en menos de 5 minutos.",
        fr: "J'alerte immédiatement notre collègue d'astreinte qui vous rappellera dans les 5 minutes.",
        pl: "Natychmiast wzywam osobę dyżurną — oddzwoni do Ciebie w ciągu 5 minut."
      });
      return {
        nx: T(lang, {
          de: "Unsere Kollegin ruft Sie in 5 Minuten an",
          en: "Our on-call colleague calls you within 5 minutes",
          it: "La collega di turno vi chiama entro 5 minuti",
          es: "Nuestra compañera de guardia le llama en 5 minutos",
          fr: "Notre collègue d'astreinte vous appelle sous 5 minutes",
          pl: "Osoba dyżurna oddzwoni w ciągu 5 minut"
        }),
        text: guidance + paging,
        calls: [["triage", tag + " · emergency numbers (" + emergNums + ") first"], ["page_on_call", "Property Management on call · call the guest within 5 min"]]
      };
    }

    if (RX.smoking.test(t)) {
      return {
        final: true,
        calls: [["resolve_fact", "house rules ← " + ctx.property.resourceId]],
        text: T(lang, {
          de: "Rauchen ist in der Wohnung nicht erlaubt. Draußen vor dem Haus ist es in Ordnung.",
          en: "Smoking isn't allowed inside the apartment. Outside the building is fine.",
          it: "Non è consentito fumare all'interno dell'appartamento. All'esterno dell'edificio va bene.",
          es: "No está permitido fumar dentro del apartamento. Fuera del edificio sí está permitido.",
          fr: "Il est interdit de fumer à l'intérieur de l'appartement. C'est autorisé à l'extérieur de l'immeuble.",
          pl: "Palenie w mieszkaniu jest zabronione. Na zewnątrz budynku jest dozwolone."
        })
      };
    }

    // 2. Access details only inside the active stay window (never past/cancelled/pre-check-in).
    var wantsAccess = (RX.access.test(t) || RX.code.test(t) || RX.wifi.test(t) || RX.backup.test(t)) && !RX.altApt.test(t);
    if (wantsAccess && win.phase !== "during") {
      return stayWindowBlocked(win, lang);
    }

    // 3. Explicit Talk-to-a-Person handover prioritized above routine domain faults (R11).
    if (RX.human.test(t)) {
      var humanBy = plus(state, 15);
      return {
        nx: T(lang, {
          de: "Lena schreibt bis " + humanBy,
          en: "Lena writes by " + humanBy,
          it: "Lena vi scrive entro le " + humanBy,
          es: "Lena le escribe antes de las " + humanBy,
          fr: "Lena vous écrit d'ici " + humanBy,
          pl: "Lena napisze do " + humanBy
        }),
        calls: [["handover_to_human", "Guest Communication · brief written · reply due " + humanBy]],
        text: T(lang, {
          de: "Gern. Lena aus unserem Gäste-Team übernimmt. Sie hat alles gelesen, Sie müssen nichts wiederholen.",
          en: "Of course. Lena from our guest team is taking over. She has read everything, so you don't need to repeat anything.",
          it: "Certamente. Lena del nostro team ospiti prende in carico la conversazione. Ha letto tutto, non dovete ripetere nulla.",
          es: "Por supuesto. Lena de nuestro equipo de atención toma el relevo. Ya ha leído todo, no hace falta que repita nada.",
          fr: "Bien sûr. Lena de notre équipe voyageurs prend le relais. Elle a tout lu, vous n'avez rien à répéter.",
          pl: "Oczywiście. Lena z naszego zespołu przejmuje rozmowę. Przeczytała wszystko, więc nie musisz niczego powtarzać."
        })
      };
    }

    // 4. Lockout / broken door code BEFORE returning static door codes!
    var isLockout = RX.lockoutDirect.test(t) || (RX.lockoutTarget.test(t) && RX.lockoutFail.test(t));
    if (isLockout && win.phase === "during") {
      if (state && state.lifeline && state.lifeline.code && state.lifeline.backupCodeVerified !== false) {
        return {
          final: true,
          apply: function (st) { if (st.lifeline) st.lifeline.hidden = false; },
          calls: [["send_backup_access", "Guest locked out · Lifeline reopened with verified backup code"]],
          text: T(lang, {
            de: "Ich helfe sofort: Die Schlüsselbox ist im Fahrradraum, links im Hof. Der Code ist " + state.lifeline.code + ". Ich habe die Anleitung wieder geöffnet — sagen Sie Bescheid, wenn Sie drin sind.",
            en: "I'm on it right away: the backup key box is in the bike room on the left of the courtyard. The code is " + state.lifeline.code + ". I've reopened Lifeline for you — tell me when you're in.",
            it: "Vi aiuto subito: la cassetta di riserva è nel locale biciclette, codice " + state.lifeline.code + ". Ho riaperto le istruzioni — fatemi sapere quando siete dentro.",
            es: "Le ayudo de inmediato: la caja de llaves de repuesto está en el cuarto de bicicletas, código " + state.lifeline.code + ". He reabierto las instrucciones; avíseme cuando entre.",
            fr: "Je vous aide tout de suite : la boîte à clés de secours est dans le local à vélos, code " + state.lifeline.code + ". J'ai rouvert les étapes — dites-moi dès que vous êtes entré.",
            pl: "Już pomagam: zapasowa skrzynka na klucze jest w rowerowni po lewej stronie podwórka, kod " + state.lifeline.code + ". Otworzyłem instrukcję — daj znać, gdy wejdziesz."
          })
        };
      }
      return {
        nx: T(lang, {
          de: "Unser Bereitschaftsteam ruft Sie bis " + urgentBy + " an",
          en: "Our on-call team contacts you by " + urgentBy,
          it: "Il nostro team di turno vi contatta entro le " + urgentBy,
          es: "Nuestro equipo de guardia le contacta antes de las " + urgentBy,
          fr: "Notre équipe d'astreinte vous contacte d'ici " + urgentBy,
          pl: "Nasz zespół dyżurny skontaktuje się do " + urgentBy
        }),
        calls: [["page_on_call", "Urgent lockout / door code failure · " + ctx.unit.resourceId + " · callback by " + urgentBy], ["handover_to_human", "Lockout rescue · do not resend failing code"]],
        text: T(lang, {
          de: "Es tut mir sehr leid, dass die Tür nicht aufgeht — ich alarmiere sofort unser Bereitschaftsteam, um Ihnen den Zugang oder Ersatzschlüssel zu ermöglichen. Sie hören innerhalb von 10 Minuten von uns (bis " + urgentBy + " Uhr).",
          en: "I'm very sorry the door won't open — I'm paging our on-call team right now to get you inside via remote unlock or verified backup access. We'll reach you within 10 minutes (by " + urgentBy + ").",
          it: "Mi dispiace molto che la porta non si apra: sto avvisando subito il nostro team di turno per farvi entrare. Vi ricontattiamo entro 10 minuti (entro le " + urgentBy + ").",
          es: "Siento mucho que la puerta no abra: estoy avisando de inmediato a nuestro equipo de guardia para darle acceso. Le contactaremos en menos de 10 minutos (antes de las " + urgentBy + ").",
          fr: "Je suis vraiment désolé que la porte ne s'ouvre pas : j'alerte immédiatement notre équipe d'astreinte pour vous ouvrir ou vous donner un accès de secours vérifié sous 10 minutes (d'ici " + urgentBy + ").",
          pl: "Bardzo przepraszam, że drzwi się nie otwierają — natychmiast wzywam nasz zespół dyżurny, aby zapewnić Ci dostęp. Skontaktujemy się w ciągu 10 minut (do " + urgentBy + ")."
        })
      };
    }

    // 5. The backup key only when the guest is locked out with verified Lifeline.
    if (RX.backup.test(t)) {
      if (state && state.lifeline && state.lifeline.code && state.lifeline.backupCodeVerified !== false) {
        return {
          final: true,
          apply: function (st) { if (st.lifeline) st.lifeline.hidden = false; },
          calls: [["send_backup_access", "Guest asked in chat · presence already proven by lock events · Lifeline reopened"]],
          text: T(lang, {
            de: "Die Schlüsselbox ist im Fahrradraum, links im Hof. Der Code ist " + state.lifeline.code + ". Ich habe die Anleitung wieder geöffnet. Sagen Sie mir Bescheid, wenn Sie drin sind.",
            en: "The key box is in the bike room, on the left side of the courtyard. The code is " + state.lifeline.code + ". I've reopened the steps for you. Tell me when you're in.",
            it: "La cassetta portachiavi è nel locale biciclette, a sinistra nel cortile. Il codice è " + state.lifeline.code + ". Ho riaperto le istruzioni. Fateci sapere quando siete dentro.",
            es: "La caja de llaves está en el cuarto de bicicletas, a la izquierda del patio. El código es " + state.lifeline.code + ". He reabierto los pasos. Avíseme cuando esté dentro.",
            fr: "La boîte à clés est dans le local à vélos, à gauche dans la cour. Le code est " + state.lifeline.code + ". J'ai rouvert les étapes. Dites-moi dès que vous êtes entré.",
            pl: "Skrzynka na klucze znajduje się w rowerowni po lewej stronie podwórka. Kod to " + state.lifeline.code + ". Ponownie otworzyłem instrukcję — daj znać, gdy wejdziesz."
          })
        };
      }
      return {
        nx: T(lang, {
          de: "Schreiben Sie mir, wenn die Tür nicht aufgeht",
          en: "Write to me if your door doesn't open",
          it: "Scrivetemi se la porta non si apre",
          es: "Escríbame si la puerta no abre",
          fr: "Écrivez-moi si la porte ne s'ouvre pas",
          pl: "Napisz, jeśli drzwi się nie otworzą"
        }),
        calls: [["guardrail", "Backup code only when the guest is locked out (proven by lock events)"]],
        text: T(lang, {
          de: "Der Ersatzschlüssel ist nur für den Fall, dass Ihre Tür nicht aufgeht. Wenn Sie davorstehen und es klappt nicht, schreiben Sie mir, und ich helfe sofort.",
          en: "The backup key is only for when your door doesn't open. If you're standing at the door and it won't open, write to me and I'll help right away.",
          it: "La chiave di riserva è solo per i casi in cui la porta non si apre. Se siete davanti alla porta e non si apre, scrivetemi e vi aiuto subito.",
          es: "La llave de repuesto es solo para cuando la puerta no abre. Si está frente a la puerta y no funciona, escríbame y le ayudaré al instante.",
          fr: "La clé de secours est réservée aux cas où la porte ne s'ouvre pas. Si vous êtes devant la porte et qu'elle ne s'ouvre pas, écrivez-moi tout de suite.",
          pl: "Klucz zapasowy udostępniamy tylko wtedy, gdy drzwi się nie otwierają. Jeśli stoisz pod drzwiami i zamek nie działa, napisz od razu."
        })
      };
    }

    // 6. Codes and wifi strictly inside the active stay window.
    if (RX.code.test(t) && !RX.altApt.test(t)) {
      if (win.phase !== "during") return stayWindowBlocked(win, lang);
      var bc = ctx.buildingCode ? (state && state.clock.day >= "2026-12-01" && ctx.property.resourceId === "prp-2907a8a99479" ? "8124#" : ctx.buildingCode) : null;
      var codeText = null;
      if (ctx.personalCode && ctx.codes.length) {
        codeText = T(lang, {
          de: "Ihr persönlicher Code ist " + ctx.personalCode + ". Er öffnet alle Türen.",
          en: "Your personal code is " + ctx.personalCode + ". It opens all the doors.",
          it: "Il vostro codice personale è " + ctx.personalCode + ". Apre tutte le porte.",
          es: "Su código personal es " + ctx.personalCode + ". Abre todas las puertas.",
          fr: "Votre code personnel est " + ctx.personalCode + ". Il ouvre toutes les portes.",
          pl: "Twój osobisty kod to " + ctx.personalCode + ". Otwiera wszystkie drzwi."
        });
      } else if (ctx.pickupCode || ctx.isKiosk) {
        var kioskCodePart = ctx.pickupCode
          ? T(lang, {
            de: "Ihr Abholcode für das KeyPoint-Schließfach in der Trafik (Ecke Stadtbahngasse / Felberstraße) ist " + ctx.pickupCode + ".",
            en: "Your pickup code for the KeyPoint locker inside the Trafik kiosk (corner of Stadtbahngasse / Felberstraße) is " + ctx.pickupCode + ".",
            it: "Il codice di ritiro per il locker KeyPoint nella tabaccheria Trafik è " + ctx.pickupCode + ".",
            es: "Su código de recogida para el casillero KeyPoint en el quiosco Trafik es " + ctx.pickupCode + ".",
            fr: "Votre code de retrait pour le casier KeyPoint au kiosque Trafik est " + ctx.pickupCode + ".",
            pl: "Twój kod odbioru do skrytki KeyPoint w kiosku Trafik to " + ctx.pickupCode + "."
          })
          : T(lang, {
            de: "Die Schlüssel liegen im KeyPoint-Schließfach in der Trafik (Ecke Stadtbahngasse / Felberstraße).",
            en: "Your keys are in the KeyPoint locker inside the Trafik kiosk (corner of Stadtbahngasse / Felberstraße).",
            it: "Le chiavi sono nel locker KeyPoint nella tabaccheria Trafik.",
            es: "Las llaves están en el casillero KeyPoint dentro del quiosco Trafik.",
            fr: "Les clés sont dans le casier KeyPoint du kiosque Trafik.",
            pl: "Klucze znajdują się w skrytce KeyPoint w kiosku Trafik."
          });
        var kioskHours = T(lang, {
          de: " Öffnungszeiten: Mo–Sa 06:00–19:00 Uhr, sonntags geschlossen (außerhalb dieser Zeiten organisieren wir eine persönliche Übergabe).",
          en: " Opening hours: Mon–Sat 06:00–19:00, closed Sundays (outside kiosk hours our team arranges a personal handover).",
          it: " Orari: lun–sab 06:00–19:00, domenica chiuso.",
          es: " Horario: lun–sáb 06:00–19:00, cerrado domingos.",
          fr: " Horaires : lun–sam 06h00–19h00, fermé le dimanche.",
          pl: " Godziny otwarcia: pon.–sob. 06:00–19:00, w niedziele zamknięte."
        });
        codeText = kioskCodePart + kioskHours;
      } else if (bc || (ctx.keyBoxNo && ctx.keyBoxCode)) {
        var parts = [];
        if (bc) parts.push(T(lang, { de: "Haustür: " + bc + ".", en: "House door: " + bc + ".", it: "Portone: " + bc + ".", es: "Puerta del edificio: " + bc + ".", fr: "Porte d'entrée : " + bc + ".", pl: "Drzwi wejściowe: " + bc + "." }));
        if (ctx.keyBoxNo && ctx.keyBoxCode) parts.push(T(lang, { de: "Schlüsselbox " + ctx.keyBoxNo + " im Fahrradraum: " + ctx.keyBoxCode + ".", en: "Key box " + ctx.keyBoxNo + " in the bike room: " + ctx.keyBoxCode + ".", it: "Cassetta chiavi " + ctx.keyBoxNo + ": " + ctx.keyBoxCode + ".", es: "Caja de llaves " + ctx.keyBoxNo + ": " + ctx.keyBoxCode + ".", fr: "Boîte à clés " + ctx.keyBoxNo + " : " + ctx.keyBoxCode + ".", pl: "Skrzynka na klucze " + ctx.keyBoxNo + ": " + ctx.keyBoxCode + "." }));
        codeText = parts.join(" ");
      } else if (ctx.steps && ctx.steps.length) {
        var visSteps = ctx.steps.filter(function (s) { return !s.lock || s.lock.classification !== "backup"; });
        if (visSteps.length) {
          codeText = visSteps.map(function (s) {
            return s.name + ": " + ((s.accessMethods && s.accessMethods[0] && s.accessMethods[0].instructions) || s.description || "");
          }).join(" ");
        }
      }
      if (!codeText) {
        return {
          nx: nxLabel(lang, later),
          calls: [["handover_to_human", "Access code missing on reservation · Guest Communication"]],
          text: T(lang, {
            de: "Ich sehe Ihren Zugangscode gerade nicht direkt im System. Eine Kollegin schickt ihn Ihnen bis " + later + " Uhr.",
            en: "I don't see your access code listed yet. A colleague will verify and send it to you by " + later + ".",
            it: "Non vedo ancora il codice di accesso registrato. Una collega lo verifica e ve lo invia entro le " + later + ".",
            es: "Todavía no veo el código de acceso registrado. Una compañera lo comprobará y se lo enviará antes de las " + later + ".",
            fr: "Je ne vois pas encore votre code d'accès enregistré. Une collègue le vérifie et vous l'envoie d'ici " + later + ".",
            pl: "Nie widzę jeszcze kodu dostępu w systemie. Nasz zespół sprawdzi go i wyśle do " + later + "."
          })
        };
      }
      return { final: true, calls: [["resolve_fact", "access code ← smart_locks / check-in message · inside the stay window"]], text: codeText };
    }

    if (RX.wifi.test(t) && !RX.altApt.test(t) && !RX.extension.test(t)) {
      if (win.phase !== "during") return stayWindowBlocked(win, lang);
      if (RX.netProblem.test(t)) {
        var routerLoc = (f.wifi && f.wifi.router) || "hallway";
        return {
          nx: T(lang, {
            de: "Schicken Sie mir ein Foto vom Router",
            en: "Send me a photo of the router",
            it: "Inviatemi una foto del router",
            es: "Envíeme una foto del router",
            fr: "Envoyez-moi une photo du routeur",
            pl: "Wyślij zdjęcie routera"
          }),
          calls: [["get_live_status", "Router in " + ctx.unit.resourceId + ": " + routerLoc]],
          text: T(lang, {
            de: "Das tut mir leid. Schicken Sie mir ein Foto vom Router (" + routerLoc + "), dann sage ich Ihnen sofort, ob es am Router oder an der Leitung liegt.",
            en: "Sorry about that. Send me a photo of the router (" + routerLoc.toLowerCase() + ") and I'll tell you whether it's the router or the line.",
            it: "Mi dispiace. Inviatemi una foto del router (" + routerLoc + ") e vi dico subito se il problema è il router o la linea.",
            es: "Lo siento. Envíeme una foto del router (" + routerLoc + ") y le diré enseguida si es el router o la línea.",
            fr: "Désolé pour cela. Envoyez-moi une photo du routeur (" + routerLoc + ") et je vous dirai tout de suite si c'est le routeur ou la ligne.",
            pl: "Przepraszam za kłopot. Wyślij zdjęcie routera (" + routerLoc + "), a od razu sprawdzę, czy problem leży po stronie routera czy łącza."
          })
        };
      }
      var calls1 = [["resolve_fact", "wifi ← " + f.wifi.source]];
      f.wifi.stale.forEach(function (s) { calls1.push(["truth_layer", s.source + " (\"" + s.title + "\") names another network: stale, ignored and flagged"]); });
      return {
        final: true,
        calls: calls1,
        text: T(lang, {
          de: "Das WLAN heißt " + f.wifi.ssid + ", das Passwort ist " + f.wifi.password + ". Der Router steht: " + f.wifi.router + ".",
          en: "The network is " + f.wifi.ssid + " and the password is " + f.wifi.password + ". The router is here: " + f.wifi.router.toLowerCase() + ".",
          it: "La rete WiFi è " + f.wifi.ssid + " e la password è " + f.wifi.password + ". Il router si trova qui: " + f.wifi.router + ".",
          es: "La red WiFi es " + f.wifi.ssid + " y la contraseña es " + f.wifi.password + ". El router está aquí: " + f.wifi.router + ".",
          fr: "Le réseau WiFi est " + f.wifi.ssid + " et le mot de passe est " + f.wifi.password + ". Le routeur se trouve ici : " + f.wifi.router + ".",
          pl: "Sieć WiFi to " + f.wifi.ssid + ", a hasło to " + f.wifi.password + ". Router znajduje się tutaj: " + f.wifi.router + "."
        })
      };
    }

    // 7. Urgent habitability & refunds (check refund before heating for post-stay claims like Owen).
    if (RX.mould.test(t)) {
      return {
        nx: nxLabel(lang, later),
        calls: [["create_case", "Mould / health · no blame · urgent review · " + ctx.unit.resourceId], ["handover_to_human", "Guest Communication + Property Management · due " + later]],
        text: T(lang, {
          de: "Das tut mir sehr leid — Schimmel nehmen wir sehr ernst, besonders wenn gesundheitliche Beschwerden oder Kinder betroffen sind. Das ist nicht Ihre Schuld. Ich eskaliere das sofort an unser Team, und Sie bekommen bis " + later + " Uhr konkrete Optionen (inklusive Alternativen).",
          en: "I'm really sorry — we take mould very seriously, especially where health or children are affected. This is not caused by you. I'm escalating this right away to our team and you'll have concrete options by " + later + ".",
          it: "Mi dispiace molto — prendiamo la muffa molto seriamente, soprattutto quando riguarda la salute. Non è colpa vostra. Sto passando il caso al nostro team e vi daremo opzioni concrete entro le " + later + ".",
          es: "Lo siento mucho — nos tomamos el moho muy en serio, especialmente por motivos de salud. No es culpa suya. Lo escalo ahora mismo a nuestro equipo y tendrá opciones concretas antes de las " + later + ".",
          fr: "Je suis vraiment désolé — nous prenons la moisissure très au sérieux, surtout pour la santé de votre famille. Ce n'est pas de votre faute. J'escalade immédiatement à notre équipe et vous aurez des options concrètes d'ici " + later + ".",
          pl: "Bardzo przepraszam — traktujemy pleśń bardzo poważnie, szczególnie ze względu na zdrowie. To nie jest Twoja wina. Natychmiast przekazuję sprawę do zespołu, a konkretne opcje otrzymasz do " + later + "."
        })
      };
    }

    if (RX.pests.test(t)) {
      return {
        nx: nxLabel(lang, later),
        calls: [["create_case", "Urgent apartment care (pests) · " + ctx.unit.resourceId], ["handover_to_human", "Guest Communication + Property Management · urgent · due " + later]],
        text: T(lang, {
          de: "Das tut mir schrecklich leid. Bitte schicken Sie uns Fotos, wenn möglich, und Sie müssen heute Nacht nicht dort schlafen — unser Team organisiert sofort eine Lösung und meldet sich bis " + later + " Uhr.",
          en: "I'm so sorry you're dealing with this. Please send us photos if you can, and you do not have to stay there tonight — our team is arranging an immediate solution and will get back to you by " + later + ".",
          it: "Mi dispiace tantissimo. Se potete inviateci delle foto, e non dovete dormire lì stanotte: il nostro team sta organizzando subito una soluzione e vi risponde entro le " + later + ".",
          es: "Lo siento muchísimo. Si puede envíenos fotos, y no tiene que dormir ahí esta noche: nuestro equipo está organizando una solución inmediata y le responderá antes de las " + later + ".",
          fr: "Je suis vraiment désolé. Si possible envoyez-nous des photos, et vous n'avez pas à dormir sur place ce soir : notre équipe organise immédiatement une solution (hôtel / remboursement) et revient vers vous d'ici " + later + ".",
          pl: "Bardzo przepraszam za tę sytuację. Jeśli możesz, wyślij nam zdjęcia — nie musisz tam dziś spać. Nasz zespół natychmiast organizuje rozwiązanie i odezwie się do " + later + "."
        })
      };
    }

    if (RX.refund.test(t)) {
      if (state && state.offer) {
        return {
          final: true,
          text: T(lang, {
            de: "Ihre Erstattung über " + state.offer.amount + " ist unterwegs und in 3–5 Tagen auf Ihrer Karte.",
            en: "Your refund of " + state.offer.amount + " is on its way and will be on your card in 3–5 days.",
            it: "Il rimborso di " + state.offer.amount + " è in arrivo e sarà sulla vostra carta entro 3–5 giorni.",
            es: "Su reembolso de " + state.offer.amount + " está en camino y llegará a su tarjeta en 3–5 días.",
            fr: "Votre remboursement de " + state.offer.amount + " est en cours et arrivera sur votre carte sous 3 à 5 jours.",
            pl: "Twój zwrot w wysokości " + state.offer.amount + " jest w drodze i pojawi się na karcie w ciągu 3–5 dni."
          })
        };
      }
      return {
        nx: nxLabel(lang, later),
        calls: [["handover_to_human", "Refund / compensation question · Guest Communication · reply due " + later]],
        text: T(lang, {
          de: "Ich prüfe das mit unserer Kollegin und melde mich bis " + later + " Uhr mit einer konkreten Rückmeldung.",
          en: "I'm checking this with a colleague and will get back to you with a concrete answer by " + later + ".",
          it: "Verifico subito con una collega e vi rispondo con una proposta concreta entro le " + later + ".",
          es: "Lo estoy revisando con una compañera y le responderé con una respuesta concreta antes de las " + later + ".",
          fr: "Je vérifie cela avec une collègue et je reviens vers vous avec une réponse concrète d'ici " + later + ".",
          pl: "Sprawdzam to z naszym zespołem i wrócę z konkretną odpowiedzią do " + later + "."
        })
      };
    }

    if (RX.heating.test(t) || RX.hotel.test(t)) {
      if (RX.resetBoiler.test(t)) {
        return {
          nx: nxLabel(lang, later),
          calls: [["guardrail", "R5 boiler guardrail · max 1 reset · dispatch heating technician"], ["create_case", "Heating / boiler repeat reset prevented · " + ctx.unit.resourceId]],
          text: T(lang, {
            de: "Bitte starten Sie die Therme nicht noch einmal neu — nach einem Reset darf nicht erneut gedrückt werden, da sonst eine Störabschaltung bleibt. Wir schicken unseren Heizungstechniker und melden uns bis " + later + " Uhr mit der Uhrzeit.",
            en: "Please do not reset the boiler again — it should only be reset once, and a repeat reset won't fix an ignition fault. We're booking a heating technician and will confirm the visit time by " + later + ".",
            it: "Per favore non riavviate di nuovo la caldaia: si può fare un solo reset. Stiamo prenotando un tecnico e vi aggiorniamo entro le " + later + ".",
            es: "Por favor, no reinicie la caldera de nuevo: solo debe hacerse un reinicio. Estamos reservando un técnico y le confirmaremos la hora antes de las " + later + ".",
            fr: "Merci de ne pas réinitialiser la chaudière une seconde fois : un seul reset est autorisé. Nous faisons venir un technicien et vous confirmons l'horaire d'ici " + later + ".",
            pl: "Proszę nie resetować kotła ponownie — dopuszczalny jest tylko jeden reset. Umawiamy technika ogrzewania i potwierdzimy godzinę wizyty do " + later + "."
          })
        };
      }
      var heaters = (f.equipment || []).filter(function (e) { return /heater/i.test(e.name); });
      var heaterInfo = heaters.length
        ? T(lang, {
          de: " In der Wohnung gibt es aktuell einen Heizlüfter (" + (heaters[0].location || "Flurschrank") + "); wir organisieren bei Bedarf zusätzliche Heizgeräte und ein warmes Hotel, falls heute keine Reparatur möglich ist.",
          en: " There is currently 1 electric heater in the apartment (" + (heaters[0].location || "hallway cupboard") + "); we are arranging extra heaters and a warm hotel if the boiler cannot be fixed today.",
          it: " Nell'appartamento c'è attualmente una stufa elettrica; stiamo organizzando stufe aggiuntive o un hotel caldo se oggi non è riparabile.",
          es: " Hay un calefactor eléctrico en el apartamento; estamos organizando más calefactores o un hotel si no se puede reparar hoy.",
          fr: " Il y a un radiateur d'appoint dans l'appartement ; nous organisons des chauffages supplémentaires ou un hôtel si la réparation n'est pas possible aujourd'hui.",
          pl: " W mieszkaniu jest obecnie 1 grzejnik elektryczny; organizujemy dodatkowe grzejniki oraz ciepły hotel na noc, jeśli usterki nie da się dziś naprawić."
        })
        : T(lang, {
          de: " Falls keine Reparatur heute möglich ist, organisieren wir eine warme Unterkunft / ein Hotel für Sie.",
          en: " If it cannot be fixed today, we will arrange a warm alternative or hotel for tonight.",
          it: " Se non è riparabile oggi, organizzeremo un hotel caldo per stanotte.",
          es: " Si no se puede reparar hoy, organizaremos un hotel para esta noche.",
          fr: " Si cela ne peut pas être réparé aujourd'hui, nous organiserons un hôtel pour ce soir.",
          pl: " Jeśli nie uda się tego naprawić dzisiaj, zorganizujemy ciepły hotel na noc."
        });
      return {
        nx: nxLabel(lang, later),
        calls: [["create_case", "Heating / hot water urgent · " + ctx.unit.resourceId], ["handover_to_human", "Property Management on call · urgent heating · due " + later]],
        text: T(lang, {
          de: "Das tut mir sehr leid — eine kalte Wohnung ohne Heizung oder Warmwasser behandeln wir sofort als dringend." + heaterInfo + " Unser Bereitschaftsteam meldet sich bis " + later + " Uhr.",
          en: "I'm very sorry — we treat a cold apartment with no heating or hot water as urgent." + heaterInfo + " Our on-call team will update you by " + later + ".",
          it: "Mi dispiace molto — trattiamo la mancanza di riscaldamento o acqua calda come urgente." + heaterInfo + " Il nostro team vi aggiorna entro le " + later + ".",
          es: "Lo siento mucho — tratamos la falta de calefacción o agua caliente como urgente." + heaterInfo + " Nuestro equipo le actualizará antes de las " + later + ".",
          fr: "Je suis vraiment désolé — nous traitons le manque de chauffage ou d'eau chaude en urgence." + heaterInfo + " Notre équipe revient vers vous d'ici " + later + ".",
          pl: "Bardzo przepraszam — brak ogrzewania lub ciepłej wody traktujemy jako pilny priorytet." + heaterInfo + " Nasz zespół dyżurny odezwie się do " + later + "."
        })
      };
    }

    // 8. "Where is …?" — resolve the object before falling back to the address.
    if (RX.where.test(t)) {
      if (RX.remote.test(t)) {
        var gn = (state && state.garageNote) || ctx.garage;
        if (gn) return { final: true, calls: [["resolve_fact", "garage remote ← " + (state && state.garageNote ? "live placement today" : "check-in message")]], text: gn };
      }
      if (RX.fuse.test(t) && ctx.unit.profile.technical && ctx.unit.profile.technical.electrical) {
        return {
          final: true,
          calls: [["resolve_fact", "fuse box ← unit technical data"]],
          text: T(lang, {
            de: "Der Sicherungskasten befindet sich hier: " + ctx.unit.profile.technical.electrical + ".",
            en: ctx.unit.profile.technical.electrical + ".",
            it: "Il quadro elettrico si trova qui: " + ctx.unit.profile.technical.electrical + ".",
            es: "El cuadro eléctrico está aquí: " + ctx.unit.profile.technical.electrical + ".",
            fr: "Le tableau électrique se trouve ici : " + ctx.unit.profile.technical.electrical + ".",
            pl: "Skrzynka z bezpiecznikami znajduje się tutaj: " + ctx.unit.profile.technical.electrical + "."
          })
        };
      }
      if (RX.router.test(t)) {
        return {
          final: true,
          calls: [["resolve_fact", "router ← unit wifi details"]],
          text: T(lang, {
            de: "Der Router steht: " + f.wifi.router + ".",
            en: "The router is here: " + f.wifi.router.toLowerCase() + ".",
            it: "Il router si trova qui: " + f.wifi.router + ".",
            es: "El router está aquí: " + f.wifi.router + ".",
            fr: "Le routeur se trouve ici : " + f.wifi.router + ".",
            pl: "Router znajduje się tutaj: " + f.wifi.router + "."
          })
        };
      }
      var eqw = findEquipment(t, ctx);
      if (eqw && eqw.hits.length && eqw.hits[0].location) {
        var e0 = eqw.hits[0];
        return {
          final: true,
          calls: [["get_live_status", e0.name + " · " + e0.status + " · " + e0.location]],
          text: T(lang, {
            de: e0.name + ": " + e0.location + (e0.status !== "operational" ? " (gerade außer Betrieb)" : "") + ".",
            en: "The " + e0.name.toLowerCase() + " is here: " + e0.location.toLowerCase() + (e0.status !== "operational" ? " (out of order right now)" : "") + ".",
            it: e0.name + ": " + e0.location + (e0.status !== "operational" ? " (fuori servizio)" : "") + ".",
            es: e0.name + ": " + e0.location + (e0.status !== "operational" ? " (fuera de servicio)" : "") + ".",
            fr: e0.name + " : " + e0.location + (e0.status !== "operational" ? " (hors service)" : "") + ".",
            pl: e0.name + ": " + e0.location + (e0.status !== "operational" ? " (niesprawne)" : "") + "."
          })
        };
      }
    }

    if (RX.address.test(t)) {
      return {
        final: true,
        calls: [["resolve_fact", "address ← " + ctx.property.resourceId]],
        text: T(lang, {
          de: "Die Adresse ist " + ctx.address.fullAddress + " (" + ctx.unit.profile.locationInBuilding + ").",
          en: "The address is " + ctx.address.fullAddress + ". " + ctx.unit.profile.locationInBuilding + ".",
          it: "L'indirizzo è " + ctx.address.fullAddress + " (" + ctx.unit.profile.locationInBuilding + ").",
          es: "La dirección es " + ctx.address.fullAddress + " (" + ctx.unit.profile.locationInBuilding + ").",
          fr: "L'adresse est " + ctx.address.fullAddress + " (" + ctx.unit.profile.locationInBuilding + ").",
          pl: "Adres to " + ctx.address.fullAddress + " (" + ctx.unit.profile.locationInBuilding + ")."
        })
      };
    }

    // 9. Cancellation (including pet-policy free cancellation) BEFORE generic checkout/pets.
    if (RX.cancel.test(t)) {
      var petNoCancel = ctx.unit.maxPetsAllowed === 0 && RX.pets.test(t);
      return {
        nx: nxLabel(lang, later),
        calls: [["handover_to_human", (petNoCancel ? "Pet policy free cancellation" : "Cancellation request") + " · Guest Communication · due " + later]],
        text: petNoCancel
          ? T(lang, {
            de: "Leider sind Haustiere in diesem Gebäude laut Hausordnung nicht erlaubt. Falls die Angabe auf der Buchungsplattform irreführend war, tut uns das sehr leid — Sie können Ihre Buchung selbstverständlich kostenlos stornieren. Eine Kollegin aus unserem Team bearbeitet die kostenlose Stornierung und meldet sich bis " + later + " Uhr.",
            en: "I'm sorry, pets aren't allowed in this building under the house rules. If the booking channel listing was misleading, we apologise — you can cancel free of charge. A colleague is handling the free cancellation and will confirm by " + later + ".",
            it: "Ci dispiace, gli animali non sono ammessi in questo edificio. Potete cancellare gratuitamente: una collega sta gestendo la cancellazione e vi conferma entro le " + later + ".",
            es: "Lo sentimos, no se admiten mascotas en este edificio. Puede cancelar sin coste: una compañera gestiona la cancelación gratuita y le confirma antes de las " + later + ".",
            fr: "Désolé, les animaux ne sont pas admis dans cet immeuble. Vous pouvez annuler sans frais : une collègue traite votre annulation et confirme d'ici " + later + ".",
            pl: "Przepraszamy, w tym budynku zwierzęta nie są dozwolone. Możesz anulować rezerwację bezpłatnie — nasz zespół potwierdzi to do " + later + "."
          })
          : T(lang, {
            de: "Verstanden — ich gebe Ihren Stornierungswunsch direkt an unser Gäste-Team weiter. Eine Kollegin prüft die Konditionen und bestätigt Ihnen alles bis " + later + " Uhr.",
            en: "Understood — I'm passing your cancellation request straight to our guest team. A colleague will confirm the terms and process it by " + later + ".",
            it: "Capito — passo subito la richiesta di cancellazione al nostro team, che vi confermerà entro le " + later + ".",
            es: "Entendido — paso su solicitud de cancelación a nuestro equipo y le confirmaremos antes de las " + later + ".",
            fr: "Compris — je transmets immédiatement votre demande d'annulation à notre équipe, qui confirmera d'ici " + later + ".",
            pl: "Rozumiem — przekazuję prośbę o anulowanie do naszego zespołu. Potwierdzimy szczegóły do " + later + "."
          })
      };
    }

    // 10. Stay changes: multi-night EXTENSION checked BEFORE same-day late check-out!
    var isSameDayCheckout = RX.sameDayCheckout.test(t);
    var isExtension = RX.extension.test(t) || RX.altApt.test(t);
    if (isExtension && !isSameDayCheckout) {
      var hasClash = !!ctx.next;
      return {
        nx: nxLabel(lang, later),
        calls: [["get_unit_timeline", "Extension request · next booking " + (ctx.next ? ctx.next.arrivalDate : "none")], ["handover_to_human", "Stay extension / availability check · due " + later]],
        text: T(lang, {
          de: "Ich prüfe sofort die Verfügbarkeit und den Preis für eine Verlängerung Ihres Aufenthalts" + (hasClash ? " (inklusive möglicher Optionen im selben Gebäude)" : "") + ". Eine Kollegin meldet sich bis " + later + " Uhr mit einer konkreten Rückmeldung.",
          en: "I'm checking availability and pricing for extending your stay" + (hasClash ? " (including options in the same building so your setup and internet stay uninterrupted)" : "") + ". A colleague will get back to you with a clear answer by " + later + ".",
          it: "Sto verificando la disponibilità e il prezzo per prolungare il vostro soggiorno. Una collega vi aggiornerà entro le " + later + ".",
          es: "Estoy comprobando la disponibilidad y el precio para ampliar su estancia. Una compañera le responderá antes de las " + later + ".",
          fr: "Je vérifie immédiatement la disponibilité et le tarif pour prolonger votre séjour. Une collègue vous répondra d'ici " + later + ".",
          pl: "Sprawdzam dostępność i cenę przedłużenia pobytu. Nasz zespół wróci z konkretną odpowiedzią do " + later + "."
        })
      };
    }

    if (isSameDayCheckout) {
      var co = win.endTime;
      var same = ctx.next && ctx.next.arrivalDate === r.departureDate;
      return {
        nx: same ? nxLabel(lang, later) : T(lang, {
          de: "Sagen Sie Ja, und ich buche es",
          en: "Say yes and I'll book it",
          it: "Dite sì e lo prenoto",
          es: "Diga sí y lo reservo",
          fr: "Dites oui et je le réserve",
          pl: "Napisz tak, a to zarezerwuję"
        }),
        calls: [["get_unit_timeline", "Next arrival " + (ctx.next ? ctx.next.arrivalDate : "none") + " · departure cleaning " + (ctx.departureCleaning ? ctx.departureCleaning.scheduledTime : "n/a")]],
        text: same
          ? T(lang, {
            de: "Check-out ist bis " + co + " Uhr. Am Abreisetag kommen neue Gäste, deshalb prüfe ich den Putzplan und sage Ihnen bis " + later + " Uhr, wie lange Sie bleiben können.",
            en: "Check-out is until " + co + ". New guests arrive that day, so I'm checking the cleaning plan. You'll know by " + later + " how long you can stay.",
            it: "Il check-out è entro le " + co + ". Quel giorno arrivano nuovi ospiti, quindi controllo il piano pulizie e vi confermo entro le " + later + ".",
            es: "El check-out es hasta las " + co + ". Ese día llegan nuevos huéspedes, así que reviso el plan de limpieza y le confirmo antes de las " + later + ".",
            fr: "Le check-out est jusqu'à " + co + ". De nouveaux voyageurs arrivent ce jour-là, je vérifie donc le planning de ménage et vous confirme d'ici " + later + ".",
            pl: "Wymeldowanie jest do " + co + ". Tego dnia przyjeżdżają nowi goście, więc sprawdzam grafik sprzątania i dam znać do " + later + "."
          })
          : T(lang, {
            de: "Check-out ist bis " + co + " Uhr. Am Abreisetag kommt niemand Neues. Ein später Check-out bis 14:00 ist möglich, für 30 €. Soll ich ihn buchen?",
            en: "Check-out is until " + co + ". Nobody arrives that day, so a late check-out until 2pm is possible for €30. Shall I book it?",
            it: "Il check-out è entro le " + co + ". Non arrivano altri ospiti quel giorno: il late check-out fino alle 14:00 è disponibile a 30 €. Volete prenotarlo?",
            es: "El check-out es hasta las " + co + ". No llegan otros huéspedes ese día: el late check-out hasta las 14:00 cuesta 30 €. ¿Lo reservo?",
            fr: "Le check-out est jusqu'à " + co + ". Personne n'arrive ce jour-là : un départ tardif jusqu'à 14h00 est possible pour 30 €. Souhaitez-vous le réserver ?",
            pl: "Wymeldowanie jest do " + co + ". Tego dnia nie ma nowych przyjazdów, więc późne wymeldowanie do 14:00 kosztuje 30 €. Czy zarezerwować?"
          })
      };
    }

    // 11. Multi-intent handling: if check-in/arrival appears alongside equipment (cot/high chair/washer) or parking, answer ALL parts!
    var eqFound = findEquipment(t, ctx);
    var wantsParking = RX.parking.test(t) || RX.remote.test(t);
    var wantsCheckin = RX.checkin.test(t);

    if (wantsCheckin && (eqFound || wantsParking)) {
      var multiTexts = [], multiCalls = [], multiNx = null;
      var ciRes = describeCheckin(ctx, lang, RX.lateArrival.test(t), later);
      multiTexts.push(ciRes.text);
      multiCalls = multiCalls.concat(ciRes.calls || []);
      if (ciRes.nx) multiNx = ciRes.nx;
      if (eqFound) {
        var eqRes = describeEquipment(eqFound, ctx, lang, later);
        multiTexts.push(eqRes.text);
        multiCalls = multiCalls.concat(eqRes.calls || []);
        if (eqRes.nx) multiNx = eqRes.nx;
      }
      if (wantsParking) {
        var pkRes = describeParking(ctx, state, lang, later);
        multiTexts.push(pkRes.text);
        multiCalls = multiCalls.concat(pkRes.calls || []);
        if (pkRes.nx) multiNx = pkRes.nx;
      }
      return multiNx
        ? { nx: multiNx, calls: multiCalls, text: multiTexts.join(" ") }
        : { final: true, calls: multiCalls, text: multiTexts.join(" ") };
    }

    if (wantsCheckin) {
      return describeCheckin(ctx, lang, RX.lateArrival.test(t), later);
    }

    // 12. Equipment with live status.
    if (eqFound) {
      return describeEquipment(eqFound, ctx, lang, later);
    }

    if (RX.broken.test(t)) {
      return {
        nx: T(lang, {
          de: "Einen Termin bis " + later,
          en: "A time by " + later,
          it: "Un orario entro le " + later,
          es: "Una hora antes de las " + later,
          fr: "Un créneau d'ici " + later,
          pl: "Termin do " + later
        }),
        calls: [["create_case", "Repair · \"" + text.slice(0, 60) + "\" · " + ctx.unit.resourceId]],
        text: T(lang, {
          de: "Das tut mir leid. Ich habe einen Reparaturfall angelegt. Sie bekommen bis " + later + " Uhr einen Termin. Ein Foto hilft uns, das richtige Teil mitzubringen.",
          en: "I'm sorry about that. I've opened a repair case, and you'll have a time by " + later + ". A photo helps us bring the right part.",
          it: "Mi dispiace. Ho aperto una segnalazione di manutenzione e vi daremo un orario entro le " + later + ". Una foto ci aiuta a portare il ricambio giusto.",
          es: "Lo siento. He abierto un aviso de reparación y tendrá una hora confirmada antes de las " + later + ". Una foto nos ayuda a llevar la pieza correcta.",
          fr: "Je suis désolé. J'ai ouvert un ticket de réparation et vous aurez un horaire d'ici " + later + ". Une photo nous aide à apporter la bonne pièce.",
          pl: "Przepraszam za problem. Otworzyłem zgłoszenie naprawy i podamy termin do " + later + ". Zdjęcie pomoże nam zabrać odpowiednią część."
        })
      };
    }

    // 13. Bunk-bed safety rule + Pet policy (supporting combined questions like Berger's pet fee + top bunk).
    var wantsBunk = RX.bunk.test(t);
    var wantsPets = RX.pets.test(t) && RX.petPolicyCue.test(t);
    if (wantsBunk || wantsPets) {
      var bpTexts = [], bpCalls = [], bpNx = null;
      if (wantsPets) {
        var ok = ctx.unit.maxPetsAllowed > 0;
        bpCalls.push(["resolve_fact", "maxPetsAllowed=" + ctx.unit.maxPetsAllowed + " ← unit · house rules"]);
        if (ok) {
          var petExtra = (r.pricing && r.pricing.extras || []).find(function (e) { return /pet/i.test(e.name); });
          var feeAmt = petExtra ? petExtra.amount : 40;
          var unpaid = petExtra && petExtra.status === "unpaid";
          bpTexts.push(T(lang, {
            de: "Ja, ein Hund ist erlaubt. Die Haustiergebühr beträgt " + feeAmt + " €" + (unpaid ? " (aktuell noch offen)" : "") + " und wird vor der Anreise per Zahlungslink bezahlt.",
            en: "Yes, one dog is allowed. The pet fee is €" + feeAmt + (unpaid ? " (currently unpaid)" : "") + ", paid by payment link before arrival.",
            it: "Sì, è ammesso un cane. Il supplemento animali è di " + feeAmt + " €, da pagare tramite link prima dell'arrivo.",
            es: "Sí, se permite un perro. El suplemento por mascota es de " + feeAmt + " €, que se paga por enlace antes de la llegada.",
            fr: "Oui, un chien est accepté. Les frais pour animal sont de " + feeAmt + " €, à régler via le lien de paiement avant l'arrivée.",
            pl: "Tak, jeden pies jest dozwolony. Opłata za zwierzę wynosi " + feeAmt + " € i jest opłacana linkiem przed przyjazdem."
          }));
        } else {
          bpNx = nxLabel(lang, later);
          bpCalls.push(["handover_to_human", "No-pets house rule · offer free cancellation · due " + later]);
          bpTexts.push(T(lang, {
            de: "Leider sind Haustiere in diesem Gebäude laut Hausordnung nicht erlaubt. Falls die Angabe auf der Buchungsplattform anders lautete, tut uns das sehr leid — Sie können die Buchung deshalb kostenlos stornieren. Eine Kollegin aus unserem Team meldet sich bis " + later + " Uhr, um das direkt für Sie zu klären.",
            en: "I'm sorry, pets aren't allowed in this building under the house rules. If the booking listing said otherwise, we apologise — you can cancel free of charge. A colleague will follow up by " + later + " to arrange that for you.",
            it: "Ci dispiace, gli animali non sono ammessi in questo edificio secondo il regolamento. Se l'annuncio indicava diversamente ci scusiamo: potete cancellare gratuitamente. Una collega vi risponde entro le " + later + ".",
            es: "Lo sentimos, no se permiten mascotas en este edificio según las normas. Si el anuncio indicaba otra cosa, le pedimos disculpas: puede cancelar gratuitamente. Una compañera le escribirá antes de las " + later + ".",
            fr: "Désolé, les animaux ne sont pas autorisés dans cet immeuble selon le règlement. Si l'annonce indiquait autre chose, nous nous excusons : vous pouvez annuler sans frais. Une collègue revient vers vous d'ici " + later + ".",
            pl: "Przepraszamy, regulamin budynku nie zezwala na zwierzęta. Jeśli oferta na portalu mówiła inaczej, przepraszamy — możesz bezpłatnie anulować rezerwację. Nasz zespół odezwie się do " + later + "."
          }));
        }
      }
      if (wantsBunk) {
        var bunkKn = ctx.knowledge.find(function (k) { return /bunk|6\+/i.test(k.latestRevision.bodyMarkdown || ""); });
        bpCalls.push(["resolve_fact", "bunk bed safety rule 6+ ← " + (bunkKn ? bunkKn.resourceId : ctx.unit.resourceId)]);
        bpTexts.push(T(lang, {
          de: "Aus Sicherheitsgründen ist das obere Stockbett erst für Kinder ab 6 Jahren geeignet. Für jüngere Kinder empfehlen wir das untere Bett — wir vermerken gern für das Reinigungsteam, das untere Bett vorzubereiten.",
          en: "For safety reasons, the top bunk is only suitable for children aged 6 and older. For younger children we recommend the lower bed — we're happy to note it for housekeeping to set up.",
          it: "Per sicurezza il letto superiore a castello è adatto solo a bambini dai 6 anni in su. Per i più piccoli consigliamo il letto inferiore.",
          es: "Por seguridad, la litera superior es solo para niños mayores de 6 años. Para niños más pequeños recomendamos la cama inferior.",
          fr: "Par sécurité, le lit superposé du haut est réservé aux enfants de 6 ans et plus. Pour les plus jeunes, nous recommandons le lit du bas.",
          pl: "Ze względów bezpieczeństwa górne łóżko piętrowe jest przeznaczone wyłącznie dla dzieci od 6 lat. Dla młodszych dzieci polecamy dolne łóżko."
        }));
      }
      return bpNx
        ? { nx: bpNx, calls: bpCalls, text: bpTexts.join(" ") }
        : { final: true, calls: bpCalls, text: bpTexts.join(" ") };
    }

    if (wantsParking) {
      return describeParking(ctx, state, lang, later);
    }

    if (RX.dirty.test(t)) {
      return {
        nx: T(lang, {
          de: "Eine Uhrzeit für die Reinigung bis " + later,
          en: "A time for the cleaner by " + later,
          it: "Un orario per la pulizia entro le " + later,
          es: "Una hora para la limpieza antes de las " + later,
          fr: "Un créneau de ménage d'ici " + later,
          pl: "Godzina sprzątania do " + later
        }),
        calls: [["create_case", "Cleanliness · \"" + text.slice(0, 60) + "\" · ask for photos · cleaning partner"]],
        text: T(lang, {
          de: "Das tut mir leid, so sollte es nicht sein. Schicken Sie mir bitte ein Foto, dann schicke ich unser Reinigungsteam vorbei.",
          en: "I'm sorry, it shouldn't be like that. Please send me a photo, and I'll send our cleaning team back.",
          it: "Mi dispiace, non dovrebbe essere così. Inviateci una foto e rimandiamo subito il team pulizie.",
          es: "Lo siento, no debería estar así. Envíeme una foto y mandaré de nuevo al equipo de limpieza.",
          fr: "Je suis désolé, cela ne devrait pas être ainsi. Envoyez-moi une photo et je renvoie notre équipe de ménage.",
          pl: "Przepraszam, tak nie powinno być. Wyślij proszę zdjęcie, a od razu wyślemy ekipę sprzątającą."
        })
      };
    }

    if (RX.cleaning.test(t) && !RX.broken.test(t)) {
      var dc = ctx.departureCleaning;
      var when = dc ? window.FDData.fmtDate(dc.scheduledDate, g ? "de" : "en") + " · " + window.FDData.fmtTime(dc.scheduledTime, g ? "de" : "en") : null;
      return {
        final: true,
        calls: [["get_unit_timeline", "Departure cleaning " + (dc ? dc.scheduledDate + " " + dc.scheduledTime + " · " + dc.assignees.join(", ") : "none planned")]],
        text: T(lang, {
          de: (when ? "Die Reinigung kommt nach Ihrem Check-out (" + when + "). " : "") + "Eine Zwischenreinigung können Sie auf Ihrer Seite unter Extras buchen.",
          en: (when ? "The cleaning comes after your check-out (" + when + "). " : "") + "You can book an express cleaning during your stay under Upgrade on your page.",
          it: (when ? "La pulizia è prevista dopo il check-out (" + when + "). " : "") + "Potete prenotare una pulizia extra durante il soggiorno nella sezione Upgrade.",
          es: (when ? "La limpieza es después del check-out (" + when + "). " : "") + "Puede reservar una limpieza extra en la sección Upgrade de su página.",
          fr: (when ? "Le ménage intervient après votre check-out (" + when + "). " : "") + "Vous pouvez réserver un ménage intermédiaire dans la section Upgrade.",
          pl: (when ? "Sprzątanie odbywa się po wymeldowaniu (" + when + "). " : "") + "Dodatkowe sprzątanie możesz zamówić na swojej stronie w sekcji Upgrade."
        })
      };
    }

    if (RX.trash.test(t)) {
      var gd = ctx.houseRules.garbageDisposal;
      var gdText = gd ? (((gd.trashLocationInstructions || [])[0] || {}).description || "") + " " + (gd.wasteSeparationInfo || "") : "";
      return {
        final: true,
        calls: [["resolve_fact", "garbage ← " + ctx.property.resourceId]],
        text: gdText
          ? T(lang, {
            de: "Müllentsorgung: " + gdText.trim(),
            en: gdText.trim(),
            it: "Raccolta rifiuti: " + gdText.trim(),
            es: "Basura: " + gdText.trim(),
            fr: "Déchets : " + gdText.trim(),
            pl: "Śmieci: " + gdText.trim()
          })
          : T(lang, {
            de: "Die Mülltonnen sind im Hof.",
            en: "The bins are in the courtyard.",
            it: "I bidoni si trovano nel cortile.",
            es: "Los contenedores están en el patio.",
            fr: "Les poubelles sont dans la cour.",
            pl: "Pojemniki na śmieci są na podwórku."
          })
      };
    }

    if (RX.luggage.test(t)) {
      var lg = knowledgeLines(ctx, /luggage|house manual/i, /luggage|locker|bags|storage|hauptbahnhof|westbahnhof/i, 3);
      if (lg) return { final: true, calls: [["search_knowledge", lg.kn.resourceId + " · \"" + lg.kn.latestRevision.title + "\""]], text: lg.text };
    }
    if (RX.pharmacy.test(t)) {
      var ph = knowledgeLines(ctx, /sunday|sonntag/i, /pharmac|apothek/i, 2);
      if (ph) {
        return {
          nx: T(lang, {
            de: "Die nächste offene Apotheke bis " + plus(state, 10),
            en: "The nearest open pharmacy by " + plus(state, 10),
            it: "Farmacia aperta più vicina entro le " + plus(state, 10),
            es: "Farmacia abierta más cercana antes de las " + plus(state, 10),
            fr: "Pharmacie ouverte la plus proche d'ici " + plus(state, 10),
            pl: "Najbliższa otwarta apteka do " + plus(state, 10)
          }),
          calls: [["search_knowledge", ph.kn.resourceId + " · pharmacy lines only · internal notes removed"], ["lookup", "Emergency pharmacy on duty near " + ctx.address.zipCode]],
          text: ph.text + T(lang, {
            de: " Ich schicke Ihnen gleich die nächste Apotheke mit Notdienst und Adresse.",
            en: " I'll send you the nearest pharmacy on duty right now, with its address.",
            it: " Vi invio subito la farmacia di turno più vicina con l'indirizzo.",
            es: " Le envío ahora mismo la farmacia de guardia más cercana con su dirección.",
            fr: " Je vous envoie tout de suite la pharmacie de garde la plus proche avec son adresse.",
            pl: " Już wysyłam najbliższą czynną aptekę dyżurną wraz z adresem."
          })
        };
      }
    }
    if (RX.shops.test(t)) {
      var sh = knowledgeLines(ctx, /sunday|sonntag/i, /supermarket|supermärkte|späti|open|offen|billa|spar|station|bahnhof/i, 3);
      if (sh) return { final: true, calls: [["search_knowledge", sh.kn.resourceId + " · internal notes removed"]], text: sh.text };
    }
    if (RX.airport.test(t)) {
      var ap = (ctx.city.nearby || []).find(function (n) { return n.type === "airport"; });
      if (ap) return { final: true, calls: [["resolve_fact", "airport ← city " + ctx.city.resourceId]], text: ap.title + ": " + ap.description };
    }

    // 14. Reports & anchored standalone thanks.
    if (RX.report.test(t)) {
      return {
        nx: T(lang, {
          de: "Erzählen Sie es mir oder schicken Sie ein Foto",
          en: "Tell me, or send a photo",
          it: "Raccontatemelo o inviate una foto",
          es: "Cuéntemelo o envíe una foto",
          fr: "Dites-moi ou envoyez une photo",
          pl: "Opisz problem lub wyślij zdjęcie"
        }),
        text: T(lang, {
          de: "Was ist passiert? Beschreiben Sie es in einem Satz oder schicken Sie ein Foto, dann kümmere ich mich darum.",
          en: "What's wrong? Tell me in a sentence or send a photo, and I'll take it from there.",
          it: "Cosa è successo? Descrivetelo in una frase o inviate una foto e me ne occupo subito.",
          es: "¿Qué ha pasado? Cuéntemelo en una frase o envíe una foto y me encargo enseguida.",
          fr: "Que s'est-il passé ? Expliquez-le en une phrase ou envoyez une photo et je m'en occupe.",
          pl: "Co się stało? Opisz to w jednym zdaniu lub wyślij zdjęcie, a od razu się tym zajmę."
        })
      };
    }

    if (RX.thanks.test(t)) {
      return {
        final: true,
        text: T(lang, {
          de: "Sehr gern! Ich bin rund um die Uhr hier.",
          en: "You're welcome! I'm here around the clock.",
          it: "Prego! Sono qui 24 ore su 24.",
          es: "¡De nada! Estoy aquí las 24 horas.",
          fr: "Avec plaisir ! Je suis là 24h/24.",
          pl: "Nie ma za co! Jestem dostępny przez całą dobę."
        })
      };
    }

    return null;
  }

  /* Nothing matched: ask, never guess, and offer a person with a time. */
  function fallback(text, ctx, state) {
    var lang = detectLang(text, ctx);
    var later = plus(state, 20);
    return {
      nx: T(lang, {
        de: "Eine Kollegin antwortet bis " + later + ", wenn Sie möchten",
        en: "A colleague answers by " + later + " if you'd like",
        it: "Una collega risponde entro le " + later + " se preferite",
        es: "Una compañera responde antes de las " + later + " si prefiere",
        fr: "Une collègue répond d'ici " + later + " si vous le souhaitez",
        pl: "Nasz zespół odpowie do " + later + ", jeśli wolisz"
      }),
      calls: [["clarify", "Not sure what the guest means · asked, did not guess · brief ready for Guest Communication"]],
      text: T(lang, {
        de: "Ich möchte das richtig verstehen. Können Sie mir etwas mehr erzählen oder ein Foto schicken? Wenn Sie lieber mit einem Menschen sprechen, übernimmt eine Kollegin.",
        en: "I want to get this right. Could you tell me a bit more, or send a photo? If you'd rather talk to a person, a colleague takes over.",
        it: "Voglio capire bene come aiutarvi. Potete darmi qualche dettaglio in più o inviare una foto? Se preferite parlare con una persona, interviene una collega.",
        es: "Quiero entenderlo bien. ¿Puede darme un poco más de detalle o enviar una foto? Si prefiere hablar con una persona, una compañera toma el relevo.",
        fr: "Je veux bien comprendre votre demande. Pouvez-vous m'en dire un peu plus ou envoyer une photo ? Si vous préférez parler à une personne, une collègue prend le relais.",
        pl: "Chcę dobrze zrozumieć, jak pomóc. Czy możesz napisać coś więcej lub wysłać zdjęcie? Jeśli wolisz porozmawiać z człowiekiem, przejmie to nasz zespół."
      })
    };
  }

  var PHOTO_LABEL = { boiler: { en: "a boiler display", de: "ein Heizungsdisplay" }, fritzbox: { en: "a router", de: "einen Router" } };

  /* The guest sent a photo, but not the one the step needs: say what we see, ask again. */
  function wrongPhoto(photo, step, ctx, state) {
    var g = ctx && ctx.lang === "de";
    var want = step.photoLabel || { en: "the right thing", de: "das Richtige" };
    var wantTxt = g ? want.de : want.en;
    var seen = typeof photo === "string" && PHOTO_LABEL[photo] ? (g ? PHOTO_LABEL[photo].de : PHOTO_LABEL[photo].en) : null;
    return {
      nx: g ? "Warte auf ein Foto von " + wantTxt : "Waiting for a photo of " + wantTxt,
      calls: [["vision", (seen ? "Photo shows " + (PHOTO_LABEL[photo].en) : "Uploaded photo, not recognised") + " · expected " + want.en + " · not used for a diagnosis"]],
      text: seen
        ? (g ? "Danke! Auf dem Foto sehe ich " + seen + ", nicht " + wantTxt + ". Können Sie mir ein Foto von " + wantTxt + " schicken?" : "Thanks! This photo shows " + seen + ", not " + wantTxt + ". Could you send me a photo of " + wantTxt + "?")
        : (g ? "Danke, ich habe das Foto zu Ihrem Fall gelegt. Darauf kann ich " + wantTxt + " noch nicht erkennen. Können Sie ein Foto aus der Nähe schicken?" : "Thanks, I've added your photo to the case. I can't make out " + wantTxt + " in it yet. Could you send a close-up?")
    };
  }

  /* A photo outside a photo step: attach it and give a next step. */
  function photoAck(photo, ctx, state) {
    var lang = normLang(ctx && ctx.lang);
    var later = plus(state, 15);
    return {
      nx: nxLabel(lang, later),
      calls: [["attach_photo", "Photo added to the conversation · Snap to Solve queue"]],
      text: T(lang, {
        de: "Danke für das Foto. Ich habe es zu Ihrem Fall gelegt, und eine Kollegin schaut es sich mit Ihnen an.",
        en: "Thanks for the photo. I've added it to your case, and a colleague will look at it with you.",
        it: "Grazie per la foto. L'ho aggiunta al vostro caso e una collega la esaminerà subito con voi.",
        es: "Gracias por la foto. La he añadido a su caso y una compañera la revisará con usted.",
        fr: "Merci pour la photo. Je l'ai ajoutée à votre dossier et une collègue va la regarder avec vous.",
        pl: "Dziękuję za zdjęcie. Dodałem je do sprawy, a nasz zespół obejrzy je razem z Tobą."
      })
    };
  }

  return { answer: answer, fallback: fallback, wrongPhoto: wrongPhoto, photoAck: photoAck, detectLang: detectLang };
})();
