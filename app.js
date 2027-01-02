'use strict';
/* BUILT (früher Hantelbuch) – Trainings-App für Manu & Rob.
   Alles, was passiert (Training, Skip, Planänderung, Tausch, Körpergewicht, Profilbild), wird als Eintrag in einem Log gespeichert:
   zuerst auf dem Handy, beim Sync in der Google-Tabelle. Der aktuelle Stand wird immer aus dem Log berechnet.
   Ausnahme: der Vault. Seine Bilder bleiben verschlüsselt nur auf diesem Handy und werden nie synchronisiert. */

const APP_VERSION = '3.12.1';
const SCRIPT_MIN = 0;            // Google-Skript entfällt ab 3.0
/* Supabase: Projekt in Frankfurt. Der Publishable Key ist öffentlich, Zugriff regeln die Zeilenrechte in der Datenbank. */
const SB_URL = (() => { try { return localStorage.getItem('built.sb.url') || 'https://orfbfukamifoqpnpdckb.supabase.co'; } catch (e) { return 'https://orfbfukamifoqpnpdckb.supabase.co'; } })();
const V3_CHAT = true;
const SB_KEY = 'sb_publishable_lRri8xqx8PzRR81-ZfarBg_sRJO9TSo';
const sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'built.auth' } });
/* 3.9.5: Sitzung nur im Vordergrund erneuern. iOS friert die App im Hintergrund ein; ein dabei abgebrochenes Erneuern
   konnte das Erneuerungs-Token verbrauchen und abmelden. Abmeldungen werden ohne Inhalte auf dem Handy notiert (auth.log). */
document.addEventListener('visibilitychange', () => { try { if (document.visibilityState === 'visible') sb.auth.startAutoRefresh(); else sb.auth.stopAutoRefresh(); } catch (e) { /* älterer Client */ } });
sb.auth.onAuthStateChange(ev => {
  if (ev !== 'SIGNED_OUT') return;
  try { const k = 'hb.auth.log', L = JSON.parse(localStorage.getItem(k) || '[]'); L.push({ at: new Date().toISOString(), manual: typeof LOGOUT_MANUAL !== 'undefined' && LOGOUT_MANUAL, online: navigator.onLine !== false, vis: document.visibilityState }); localStorage.setItem(k, JSON.stringify(L.slice(-20))); } catch (e) { /* egal */ }
});
/* Personen: ich, dann meine Crew, dann Freunde. Kennung ist die Profil-ID, angezeigt wird der Name. */
let PROFILES = (() => { try { return JSON.parse(localStorage.getItem('hb.profiles') || '{}'); } catch (e) { return {}; } })();
let CREW = (() => { try { return JSON.parse(localStorage.getItem('hb.crew') || 'null'); } catch (e) { return null; } })();
let PEOPLE = [];
function computePeople() {
  const me = (() => { try { return (JSON.parse(localStorage.getItem('hb.cfg') || '{}') || {}).me; } catch (e) { return null; } })();
  const crew = CREW && Array.isArray(CREW.members) ? CREW.members : [];
  const friends = Object.values(PROFILES).filter(p => p.friend).map(p => p.id);
  PEOPLE = [...new Set([me, ...crew, ...friends].filter(Boolean))];
}
computePeople();
const pname = p => (typeof p === 'string' && p.startsWith('crew:') ? (CREW && CREW.name) || 'Crew' : (PROFILES[p] && PROFILES[p].name) || (p && p.length < 20 ? p : 'Buddy'));
const crewKey = () => (CREW && CREW.id ? 'crew:' + CREW.id : null);
const isCrewKey = p => typeof p === 'string' && p.startsWith('crew:');
const nm = p => esc(pname(p));
const DAYS = ['A', 'B', 'C', 'D', 'E', 'F'];    // interne Kennung der Trainingstage (bis zu 6 pro Plan), angezeigt werden die Kürzel
const DAY_SHORT = { A: 'B&T', B: 'R&B', C: 'B&B', D: 'T4', E: 'T5', F: 'T6' };
const DAY_TONE = { A: 'y', B: 'm', C: 'c', D: 'g', E: 'r', F: 'v' };   // Gelb, Magenta, Cyan, dann die Mischfarben Grün, Rot, Violett
const EMPTY_DAY = { title: '', short: '', exercises: [] };
// Pläne: „crew“ = Crew-Plan (Änderungen gehen als Vorschlag an die Crew), „mine“ = Mein Plan (nur für mich)
const PD = pl => DAYS.filter(d => pl && pl[d]);   // vorhandene Tage eines Plans in fester Reihenfolge
const TYPE_LABEL = { kg: 'Gewicht', bw: 'Körpergewicht', time: 'Zeit', tr: 'Zeit + Wdh.', ca: 'Cardio', kt: 'Gewicht × Zeit' };
const LIB_TYPES = ['kg', 'bw', 'time', 'tr', 'ca'];
const fromLab = type => (isTimed(type) ? 'Sek. von' : type === 'ca' ? 'Min. von' : 'Wdh. von');   // 3.11: „kt“ (Gewicht × Zeit) gibt es nur im Training beim Ziel Ausdauer, nicht im Plan
/* 3.11: Cardio-Geräte (Manu 24.12.: Laufband, Rad, Rudergerät, Crosstrainer, Stepper). Ein Satz = Minuten (r) + Gerätewerte (v, u).
   Steigerung erst die Dauer (höchstens +10 % je Woche), oben in der Spanne dann die Stufe (ACSM 2018, Kap. 6: Dauer vor Intensität). */
const CA_F = { laufband: [['v', 'km/h', 'decimal'], ['u', 'Steigung %', 'decimal']], rad: [['v', 'Watt', 'numeric']], rudergeraet: [['v', 'Meter', 'numeric'], ['u', 'Stufe', 'numeric']], crosstrainer: [['v', 'Stufe', 'numeric']], stepper: [['v', 'Stufe', 'numeric']] };
const CA_LVL = { laufband: ['u', 1, 'Steigung'], rad: ['v', 10, 'Watt'], rudergeraet: ['u', 1, 'Stufe'], crosstrainer: ['v', 1, 'Stufe'], stepper: ['v', 1, 'Stufe'] };
const caF = x => CA_F[x.tpl] || CA_F[x.id] || [['v', 'Stufe', 'numeric']];
const caL = x => CA_LVL[x.tpl] || CA_LVL[x.id] || ['v', 1, 'Stufe'];
const CA_FEEL = { a4: 'Locker', a2: 'Gut', a1: 'Hart', lim: 'Limit', locker: 'Gut', passt: 'Hart', limit: 'Limit' };
const CARDIO_GOAL = 150;   // Minuten je Woche bei moderater Belastung (WHO 2020), nur beim Ziel Ausdauer
// 3.11: Gewicht × Zeit beim Ziel Ausdauer: 45–90 s je Satz, dann +1 Stufe und die Zeit geht zurück (Manu 24.12.)
const KT_RANGE = [45, 90];
const isTimed = type => type === 'time' || type === 'tr';   // Übungen mit Timer
const REM_WHY = { zeit: 'Zeit', geraet: 'Gerät belegt', erschoepft: 'Erschöpft', schmerz: 'Schmerzen' };   // Grund für − Satz
const ADD_WHY = { b: 'Bonus', r: 'Wiederholung' };   // Grund für + Satz
const REGEN_H = 48;   // empfohlene Regeneration zwischen zwei gleichen Trainingstagen in Stunden
const WARMUP_DEFAULT = new Set(['bankdruecken', 'lh-rudern', 'kniebeugen', 'rdl']);
const WARMUP = [0.6, 6];         // ein Aufwärmsatz: 60 % × 6
const FEEL = { leicht: 'Leicht', passt: 'Passt', schwer: 'Schwer' };   // alte Bewertung pro Übung (bis 1.5)
const SET_FEEL = { a4: '4+', a2: '2–3', a1: '1', lim: 'Limit', locker: '2–3', passt: '1', limit: 'Limit' };  // Bewertung pro Satz (ab 1.6)
const RIR = { a4: 4, a2: 2.5, a1: 1, lim: 0, locker: 2.5, passt: 1, limit: 0 };  // geschätzte Wiederholungen im Tank, für die Maximalkraft-Schätzung
const LIB_MIN_SCRIPT = 5;          // ab dieser Skript-Version liegt die Bibliothek als Blatt in der Tabelle
const OLD_PRESETS = [{ name: 'Dips, Klimmzüge', pct: 100 }, { name: 'Liegestütze', pct: 65 }, { name: 'Knie-Liegestütze', pct: 50 }, { name: 'Beinheben', pct: 35 }, { name: 'Nur Wiederholungen', pct: 0 }];
const PAUSE_DAYS = 28;   // 3.11: einzelne Übung über 4 Wochen nicht dran → −10 %, ohne Einstieg (Manu 21.12.)
// 3.9.9.3: Zeitübungen bewerten nach Sekunden, die noch drin gewesen wären (gleiche Schlüssel wie bei Wiederholungen)
const TIME_FEEL = { a4: '+15s', a2: '5–10s', a1: '5s', lim: 'Limit', locker: '5–10s', passt: '5s', limit: 'Limit' };
const feelLab = (type, f) => (type === 'time' || type === 'kt' ? TIME_FEEL : type === 'ca' ? CA_FEEL : SET_FEEL)[f] || '';
// 3.9.9.3: Übungen je Seite. SIDE_HOLD: Halteübung, der Timer läuft links, 7 s Wechsel, rechts. PER_SIDE: Wiederholungen je Seite.
const SIDE_HOLD = new Set(['seitstuetz', 'seitstuetz-knie', 'seitstuetz-stern', 'seitstuetz-erhoeht', 'copenhagen', 'plank-bein', 'plank-diagonal', 'l-sit-einbein']), SIDE_SWITCH = 7;
const PER_SIDE = new Set([...SIDE_HOLD, 'seitstuetz-hueftheben', 'kh-rudern', 'konzentrationscurls', 'bulgarian', 'step-ups']);
const DELOAD_WEEKS = 8;
const DELOAD_WEEKS_PLATEAU = 4;

function ex(id, name, type, sets, min, max, step, cue) {
  return { id, name, type, sets, min, max, step, cue, video: '', image: '', warmup: WARMUP_DEFAULT.has(id), personal: false };
}
const DEFAULT_PLAN = {
  A: { title: 'Brust & Trizeps', short: 'B&T', exercises: [
    ex('bankdruecken', 'Bankdrücken (Langhantel)', 'kg', 4, 6, 8, 2.5, 'Schulterblätter zusammen, Füße fest am Boden, Stange zur unteren Brust führen, Ellbogen ca. 45° vom Körper.'),
    ex('schraegbank', 'Schrägbankdrücken (Kurzhantel, 30°)', 'kg', 3, 8, 12, 2, 'Hanteln tief absenken, oben nicht zusammenschlagen.'),
    ex('dips', 'Dips (Brust-Fokus)', 'bw', 3, 8, 12, 2.5, 'Oberkörper leicht nach vorn, absenken bis der Oberarm parallel zum Boden ist.'),
    ex('kabelflys', 'Kabelzug-Flys', 'kg', 3, 12, 15, 1.25, 'Leicht gebeugte Arme, Hände vor der Brust zusammenführen, 1 Sek. halten.'),
    ex('ueberkopf-trizeps', 'Überkopf-Trizepsstrecken am Kabel', 'kg', 3, 10, 12, 1.25, 'Ellbogen eng und fix, volle Dehnung hinter dem Kopf.'),
    ex('trizeps-seil', 'Trizepsdrücken am Kabel (Seil)', 'kg', 3, 12, 15, 1.25, 'Oberarme am Körper, unten das Seil auseinanderziehen.')
  ] },
  B: { title: 'Rücken & Bizeps', short: 'R&B', exercises: [
    ex('klimmzuege', 'Klimmzüge', 'bw', 4, 6, 10, 2.5, 'Schulterblätter zuerst nach unten ziehen, Brust zur Stange, unten ganz ausstrecken. Mit Unterstützung: Gewicht negativ eintragen.'),
    ex('lh-rudern', 'Langhantelrudern vorgebeugt', 'kg', 4, 6, 8, 2.5, 'Rücken gerade, Oberkörper ca. 45°, Stange zum Bauchnabel ziehen.'),
    ex('kabelrudern', 'Kabelrudern sitzend (enger Griff)', 'kg', 3, 10, 12, 2.5, 'Brust raus, Ellbogen eng nach hinten, vorne kontrolliert dehnen.'),
    ex('facepulls', 'Face Pulls am Kabel', 'kg', 3, 12, 15, 1.25, 'Seil auf Augenhöhe, Hände neben die Ohren ziehen, Schultern nach außen drehen.'),
    ex('sz-curls', 'Langhantel-Curls (SZ-Stange)', 'kg', 3, 8, 12, 2.5, 'Ellbogen am Körper, kein Schwung aus dem Rücken.'),
    ex('hammer-curls', 'Hammer-Curls (Kurzhantel)', 'kg', 3, 10, 12, 2, 'Neutraler Griff, langsam absenken.')
  ] },
  C: { title: 'Beine & Bauch', short: 'B&B', exercises: [
    ex('kniebeugen', 'Kniebeugen (Langhantel)', 'kg', 4, 6, 8, 2.5, 'Füße schulterbreit, Knie über den Zehen, mindestens bis Oberschenkel parallel, Rücken neutral.'),
    ex('rdl', 'Rumänisches Kreuzheben', 'kg', 3, 8, 10, 2.5, 'Knie leicht gebeugt, Hüfte nach hinten schieben, Stange nah am Bein, Dehnung im Beinbizeps.'),
    ex('beinpresse', 'Beinpresse', 'kg', 3, 10, 12, 5, 'Unterer Rücken bleibt am Polster, Knie oben nicht ganz durchstrecken.'),
    ex('beinbeuger', 'Beinbeuger', 'kg', 3, 10, 12, 2.5, 'Hüfte fest aufs Polster, langsam zurückführen.'),
    ex('wadenheben', 'Wadenheben stehend', 'kg', 3, 12, 15, 2.5, 'Unten voll dehnen, oben 1 Sek. halten.'),
    ex('beinheben', 'Hängendes Beinheben', 'bw', 3, 10, 15, 0, 'Becken einrollen statt nur die Beine zu schwingen. Alternative: Kabel-Crunch.'),
    ex('plank', 'Plank', 'time', 3, 30, 60, 0, 'Körper in einer Linie, Bauch und Po anspannen.')
  ] }
};

/* ---------- Muskeln: Körper-Illustration (eigene Zeichnung) und Bibliothek ---------- */
const BODY = {"sil":"M91.0,50.0C87.8,53.0 92.2,63.8 90.0,68.0C87.8,72.2 82.7,73.3 78.0,75.0C73.3,76.7 66.5,76.5 62.0,78.0C57.5,79.5 53.8,80.7 51.0,84.0C48.2,87.3 46.2,92.0 45.0,98.0C43.8,104.0 44.7,111.7 44.0,120.0C43.3,128.3 41.7,140.3 41.0,148.0C40.3,155.7 40.8,159.0 40.0,166.0C39.2,173.0 37.3,182.0 36.0,190.0C34.7,198.0 33.1,206.7 32.0,214.0C30.9,221.3 30.8,228.7 29.5,234.0C28.2,239.3 25.4,241.3 24.0,246.0C22.6,250.7 20.7,257.7 21.0,262.0C21.3,266.3 23.8,271.7 25.7,272.0C27.6,272.3 30.9,268.0 32.7,264.0C34.5,260.0 34.8,254.0 36.7,248.0C38.6,242.0 41.8,236.3 44.0,228.0C46.2,219.7 48.3,207.0 50.0,198.0C51.7,189.0 52.8,181.7 54.0,174.0C55.2,166.3 56.0,159.0 57.0,152.0C58.0,145.0 58.8,136.0 60.0,132.0C61.2,128.0 62.8,125.0 64.0,128.0C65.2,131.0 66.2,141.7 67.0,150.0C67.8,158.3 69.0,169.0 69.0,178.0C69.0,187.0 67.7,196.7 67.0,204.0C66.3,211.3 66.2,214.3 65.0,222.0C63.8,229.7 61.0,239.3 59.5,250.0C58.0,260.7 56.5,274.7 55.9,286.0C55.3,297.3 56.0,309.0 55.9,318.0C55.8,327.0 55.9,331.0 55.1,340.0C54.3,349.0 51.9,361.7 51.1,372.0C50.3,382.3 50.4,394.3 50.3,402.0C50.2,409.7 51.0,413.7 50.3,418.0C49.6,422.3 46.2,425.0 46.0,428.0C45.8,431.0 46.0,434.7 49.0,436.0C52.0,437.3 61.3,438.0 64.0,436.0C66.7,434.0 65.0,428.3 65.0,424.0C65.0,419.7 63.6,417.3 64.3,410.0C65.0,402.7 67.3,390.0 69.1,380.0C70.8,370.0 73.2,358.3 74.8,350.0C76.3,341.7 76.7,338.3 78.4,330.0C80.1,321.7 82.9,310.7 85.2,300.0C87.5,289.3 90.0,274.0 92.5,266.0C95.0,258.0 98.8,254.3 100.0,252.0C101.2,249.7 98.8,249.7 100.0,252.0C101.2,254.3 105.0,258.0 107.5,266.0C110.0,274.0 112.5,289.3 114.8,300.0C117.1,310.7 119.9,321.7 121.6,330.0C123.3,338.3 123.7,341.7 125.2,350.0C126.8,358.3 129.2,370.0 130.9,380.0C132.7,390.0 135.0,402.7 135.7,410.0C136.4,417.3 134.9,419.7 135.0,424.0C135.1,428.3 133.3,434.0 136.0,436.0C138.7,438.0 148.0,437.3 151.0,436.0C154.0,434.7 154.2,431.0 154.0,428.0C153.8,425.0 150.4,422.3 149.7,418.0C149.0,413.7 149.8,409.7 149.7,402.0C149.6,394.3 149.7,382.3 148.9,372.0C148.1,361.7 145.7,349.0 144.9,340.0C144.1,331.0 144.2,327.0 144.1,318.0C144.0,309.0 144.7,297.3 144.1,286.0C143.5,274.7 142.0,260.7 140.5,250.0C139.0,239.3 136.2,229.7 135.0,222.0C133.8,214.3 133.7,211.3 133.0,204.0C132.3,196.7 131.0,187.0 131.0,178.0C131.0,169.0 132.2,158.3 133.0,150.0C133.8,141.7 134.8,131.0 136.0,128.0C137.2,125.0 138.8,128.0 140.0,132.0C141.2,136.0 142.0,145.0 143.0,152.0C144.0,159.0 144.8,166.3 146.0,174.0C147.2,181.7 148.3,189.0 150.0,198.0C151.7,207.0 153.8,219.7 156.0,228.0C158.2,236.3 161.4,242.0 163.3,248.0C165.2,254.0 165.5,260.0 167.3,264.0C169.1,268.0 172.4,272.3 174.3,272.0C176.2,271.7 178.7,266.3 179.0,262.0C179.3,257.7 177.4,250.7 176.0,246.0C174.6,241.3 171.8,239.3 170.5,234.0C169.2,228.7 169.1,221.3 168.0,214.0C166.9,206.7 165.3,198.0 164.0,190.0C162.7,182.0 160.8,173.0 160.0,166.0C159.2,159.0 159.7,155.7 159.0,148.0C158.3,140.3 156.7,128.3 156.0,120.0C155.3,111.7 156.2,104.0 155.0,98.0C153.8,92.0 151.8,87.3 149.0,84.0C146.2,80.7 142.5,79.5 138.0,78.0C133.5,76.5 126.7,76.7 122.0,75.0C117.3,73.3 112.2,72.2 110.0,68.0C107.8,63.8 112.2,53.0 109.0,50.0C105.8,47.0 94.2,47.0 91.0,50.0Z","names":{"brust_o":["Obere Brust","Pectoralis major, Pars clavicularis"],"brust_u":["Untere Brust","Pectoralis major, Pars sternocostalis"],"serratus":["Sägemuskel","Serratus anterior"],"schulter_v":["Vordere Schulter","Deltoideus, Pars clavicularis"],"schulter_s":["Seitliche Schulter","Deltoideus, Pars acromialis"],"schulter_h":["Hintere Schulter","Deltoideus, Pars spinalis"],"nacken":["Nacken","Trapezius, Pars descendens"],"trapez_mu":["Mittlerer/unterer Trapez","Trapezius, Pars transversa et ascendens"],"rhomboiden":["Rautenmuskeln","Rhomboideus major/minor"],"rotatoren":["Rotatorenmanschette","Infraspinatus, Teres minor"],"teres":["Großer Rundmuskel","Teres major"],"latissimus":["Latissimus","Latissimus dorsi"],"ruecken_u":["Rückenstrecker","Erector spinae"],"bizeps":["Bizeps","Biceps brachii"],"brachialis":["Oberarmmuskel","Brachialis"],"brachiorad":["Oberarmspeichenmuskel","Brachioradialis"],"ua_beuger":["Unterarmbeuger","Flexoren des Unterarms"],"ua_strecker":["Unterarmstrecker","Extensoren des Unterarms"],"trizeps_l":["Trizeps, langer Kopf","Triceps brachii, Caput longum"],"trizeps_s":["Trizeps, seitlicher Kopf","Triceps brachii, Caput laterale"],"bauch":["Gerader Bauchmuskel","Rectus abdominis"],"bauch_s":["Schräge Bauchmuskeln","Obliquus externus abdominis"],"hueftbeuger":["Hüftbeuger","Iliopsoas"],"gluteus_m":["Mittlerer Gesäßmuskel","Gluteus medius"],"gluteus":["Großer Gesäßmuskel","Gluteus maximus"],"quad_rf":["Gerader Oberschenkelmuskel","Rectus femoris"],"quad_vl":["Äußerer Quadrizeps","Vastus lateralis"],"quad_vm":["Innerer Quadrizeps","Vastus medialis"],"adduktoren":["Adduktoren","Adductor longus/magnus"],"hams_a":["Beinbeuger außen","Biceps femoris"],"hams_i":["Beinbeuger innen","Semitendinosus, Semimembranosus"],"waden":["Zwillingswadenmuskel","Gastrocnemius"],"soleus":["Schollenmuskel","Soleus"],"schienbein":["Schienbeinmuskel","Tibialis anterior"]},"front":[["brust_o","M99.4,83.7C97.6,81.4 92.5,80.0 88.4,79.4C84.3,78.9 78.7,79.1 75.0,80.5C71.2,81.9 66.0,86.1 66.0,88.1C66.0,90.0 71.2,91.5 75.0,92.4C78.7,93.3 84.3,93.3 88.4,93.5C92.5,93.6 97.6,95.1 99.4,93.5C101.2,91.8 101.2,86.1 99.4,83.7Z M100.6,93.5C102.4,95.1 107.5,93.6 111.6,93.5C115.7,93.3 121.3,93.3 125.0,92.4C128.8,91.5 134.0,90.0 134.0,88.1C134.0,86.1 128.8,81.9 125.0,80.5C121.3,79.1 115.7,78.9 111.6,79.4C107.5,80.0 102.4,81.4 100.6,83.7C98.8,86.1 98.8,91.8 100.6,93.5Z",84.6,87.3],["brust_u","M99.4,95.2C97.7,90.7 92.8,95.3 88.8,95.2C84.8,95.0 79.3,94.1 75.4,94.1C71.5,94.1 67.2,93.2 65.3,95.2C63.5,97.1 63.3,102.0 64.2,106.0C65.1,109.9 67.6,115.7 70.9,118.9C74.3,122.2 79.7,124.9 84.4,125.4C89.0,125.9 96.4,127.2 98.9,122.2C101.4,117.1 101.1,99.7 99.4,95.2Z M101.1,122.2C103.6,127.2 111.0,125.9 115.6,125.4C120.3,124.9 125.7,122.2 129.1,118.9C132.4,115.7 134.9,109.9 135.8,106.0C136.7,102.0 136.5,97.1 134.7,95.2C132.8,93.2 128.5,94.1 124.6,94.1C120.7,94.1 115.2,95.0 111.2,95.2C107.2,95.3 102.3,90.7 100.6,95.2C98.9,99.7 98.6,117.1 101.1,122.2Z",81.0,106.5],["serratus","M65.9,123.2C64.2,123.7 62.0,126.4 61.4,129.7C60.9,132.9 61.4,139.7 62.5,142.6C63.7,145.5 66.6,148.0 68.1,146.9C69.6,145.9 70.9,139.6 71.5,136.1C72.1,132.7 72.4,128.6 71.5,126.4C70.6,124.3 67.6,122.6 65.9,123.2Z M128.5,126.4C127.6,128.6 127.9,132.7 128.5,136.1C129.1,139.6 130.4,145.9 131.9,146.9C133.4,148.0 136.3,145.5 137.5,142.6C138.6,139.7 139.1,132.9 138.6,129.7C138.0,126.4 135.8,123.7 134.1,123.2C132.4,122.6 129.4,124.3 128.5,126.4Z",66.8,134.2],["schulter_v","M70.8,78.8C70.1,77.0 65.2,79.1 63.0,80.9C60.7,82.7 58.3,85.6 57.4,89.6C56.4,93.5 56.8,100.4 57.4,104.7C57.9,109.0 59.4,115.5 60.7,115.5C62.0,115.5 64.1,108.7 65.2,104.7C66.3,100.7 66.5,96.1 67.5,91.7C68.4,87.4 71.6,80.6 70.8,78.8Z M132.5,91.7C133.5,96.1 133.7,100.7 134.8,104.7C135.9,108.7 138.0,115.5 139.3,115.5C140.6,115.5 142.1,109.0 142.6,104.7C143.2,100.4 143.6,93.5 142.6,89.6C141.7,85.6 139.3,82.7 137.0,80.9C134.8,79.1 129.9,77.0 129.2,78.8C128.4,80.6 131.6,87.4 132.5,91.7Z",63.1,95.1],["schulter_s","M59.7,78.6C59.1,77.9 53.9,81.8 51.8,85.1C49.8,88.3 47.9,93.5 47.4,98.0C46.8,102.5 47.4,108.8 48.5,112.1C49.6,115.3 52.8,118.7 54.1,117.5C55.4,116.2 56.1,109.2 56.3,104.5C56.5,99.8 54.6,93.7 55.2,89.4C55.8,85.1 60.2,79.3 59.7,78.6Z M144.8,89.4C145.4,93.7 143.5,99.8 143.7,104.5C143.9,109.2 144.6,116.2 145.9,117.5C147.2,118.7 150.4,115.3 151.5,112.1C152.6,108.8 153.2,102.5 152.6,98.0C152.1,93.5 150.2,88.3 148.2,85.1C146.1,81.8 140.9,77.9 140.3,78.6C139.8,79.3 144.2,85.1 144.8,89.4Z",53.3,97.9],["nacken","M89.6,63.3C87.8,63.1 85.0,68.5 81.8,70.9C78.6,73.2 70.2,75.9 70.6,77.4C71.0,78.8 80.3,80.4 84.0,79.5C87.8,78.6 92.1,74.7 93.0,72.0C93.9,69.3 91.5,63.5 89.6,63.3Z M107.0,72.0C107.9,74.7 112.2,78.6 116.0,79.5C119.7,80.4 129.0,78.8 129.4,77.4C129.8,75.9 121.4,73.2 118.2,70.9C115.0,68.5 112.2,63.1 110.4,63.3C108.5,63.5 106.1,69.3 107.0,72.0Z",83.8,72.6],["latissimus","M64.8,127.0C63.5,127.4 62.4,133.5 62.5,137.8C62.7,142.1 64.6,151.1 65.9,152.9C67.2,154.7 69.6,151.5 70.4,148.6C71.1,145.7 71.3,139.2 70.4,135.6C69.5,132.0 66.1,126.6 64.8,127.0Z M129.6,135.6C128.7,139.2 128.9,145.7 129.6,148.6C130.4,151.5 132.8,154.7 134.1,152.9C135.4,151.1 137.3,142.1 137.5,137.8C137.6,133.5 136.5,127.4 135.2,127.0C133.9,126.6 130.5,132.0 129.6,135.6Z",67,150],["bizeps","M56.3,116.2C55.0,116.2 53.1,118.8 51.8,122.7C50.5,126.7 49.2,134.4 48.4,140.0C47.7,145.6 47.0,151.7 47.3,156.2C47.7,160.7 49.2,166.8 50.7,167.0C52.2,167.2 55.0,162.1 56.3,157.3C57.6,152.4 58.0,143.6 58.5,137.8C59.1,132.1 60.0,126.3 59.6,122.7C59.3,119.1 57.6,116.2 56.3,116.2Z M140.4,122.7C140.0,126.3 140.9,132.1 141.5,137.8C142.0,143.6 142.4,152.4 143.7,157.3C145.0,162.1 147.8,167.2 149.3,167.0C150.8,166.8 152.3,160.7 152.7,156.2C153.0,151.7 152.3,145.6 151.6,140.0C150.8,134.4 149.5,126.7 148.2,122.7C146.9,118.8 145.0,116.2 143.7,116.2C142.4,116.2 140.7,119.1 140.4,122.7Z",53,136],["brachialis","M48.3,126.4C47.9,126.4 45.8,134.5 44.9,139.4C44.0,144.3 42.7,150.9 42.7,155.6C42.7,160.3 44.2,167.3 44.9,167.5C45.6,167.7 46.8,161.4 47.1,156.7C47.5,152.0 47.0,144.4 47.1,139.4C47.3,134.4 48.6,126.4 48.3,126.4Z M152.9,139.4C153.0,144.4 152.5,152.0 152.9,156.7C153.2,161.4 154.4,167.7 155.1,167.5C155.8,167.3 157.3,160.3 157.3,155.6C157.3,150.9 156.0,144.3 155.1,139.4C154.2,134.5 152.1,126.4 151.7,126.4C151.4,126.4 152.7,134.4 152.9,139.4Z",45.8,147.5],["brachiorad","M44.4,167.2C43.1,167.9 41.4,170.9 39.9,175.8C38.4,180.6 36.6,189.7 35.5,196.3C34.3,203.0 33.0,211.4 33.2,215.8C33.4,220.1 35.3,224.2 36.6,222.2C37.9,220.2 39.6,210.2 41.1,203.9C42.6,197.6 44.4,189.8 45.5,184.4C46.7,179.0 48.0,174.3 47.8,171.5C47.6,168.6 45.7,166.4 44.4,167.2Z M152.2,171.5C152.0,174.3 153.3,179.0 154.5,184.4C155.6,189.8 157.4,197.6 158.9,203.9C160.4,210.2 162.1,220.2 163.4,222.2C164.7,224.2 166.6,220.1 166.8,215.8C167.0,211.4 165.7,203.0 164.5,196.3C163.4,189.7 161.6,180.6 160.1,175.8C158.6,170.9 156.9,167.9 155.6,167.2C154.3,166.4 152.4,168.6 152.2,171.5Z",40.5,192.1],["ua_beuger","M50.4,168.7C49.3,169.8 48.4,175.7 47.1,181.7C45.8,187.6 44.1,196.6 42.6,204.3C41.1,212.1 38.4,222.9 38.1,228.1C37.8,233.3 39.5,238.0 41.0,235.7C42.5,233.3 45.3,221.4 47.1,214.1C48.8,206.7 50.4,197.9 51.5,191.4C52.7,184.9 54.0,178.9 53.8,175.2C53.6,171.4 51.5,167.6 50.4,168.7Z M146.2,175.2C146.0,178.9 147.3,184.9 148.5,191.4C149.6,197.9 151.2,206.7 152.9,214.1C154.7,221.4 157.5,233.3 159.0,235.7C160.5,238.0 162.2,233.3 161.9,228.1C161.6,222.9 158.9,212.1 157.4,204.3C155.9,196.6 154.2,187.6 152.9,181.7C151.6,175.7 150.7,169.8 149.6,168.7C148.5,167.6 146.4,171.4 146.2,175.2Z",46.5,199.9],["bauch","M99.4,123.5C97.3,107.2 89.3,120.1 86.6,122.5C83.9,124.8 83.8,129.7 83.3,137.6C82.7,145.5 82.9,159.4 83.3,170.0C83.6,180.6 84.0,193.7 85.5,201.3C87.0,208.9 89.9,212.1 92.2,215.3C94.6,218.6 98.2,236.0 99.4,220.7C100.6,205.4 101.5,139.9 99.4,123.5Z M100.6,220.7C101.8,236.0 105.4,218.6 107.8,215.3C110.1,212.1 113.0,208.9 114.5,201.3C116.0,193.7 116.4,180.6 116.7,170.0C117.1,159.4 117.3,145.5 116.7,137.6C116.2,129.7 116.1,124.8 113.4,122.5C110.7,120.1 102.7,107.2 100.6,123.5C98.5,139.9 99.4,205.4 100.6,220.7Z",92,178],["bauch_s","M82.6,126.2C81.1,122.8 74.7,124.6 72.5,128.3C70.2,132.1 69.3,140.8 69.1,148.9C68.9,157.0 70.2,168.8 71.4,176.9C72.5,185.0 73.8,192.2 75.8,197.5C77.9,202.7 82.6,211.3 83.7,208.3C84.8,205.2 82.9,189.0 82.6,179.1C82.2,169.2 81.4,157.7 81.4,148.9C81.4,140.0 84.0,129.6 82.6,126.2Z M118.6,148.9C118.6,157.7 117.8,169.2 117.4,179.1C117.1,189.0 115.2,205.2 116.3,208.3C117.4,211.3 122.1,202.7 124.2,197.5C126.2,192.2 127.5,185.0 128.6,176.9C129.8,168.8 131.1,157.0 130.9,148.9C130.7,140.8 129.8,132.1 127.5,128.3C125.3,124.6 118.9,122.8 117.4,126.2C116.0,129.6 118.6,140.0 118.6,148.9Z",76,160],["hueftbeuger","M87.0,212.0C84.5,210.0 80.9,211.8 80.2,215.2C79.6,218.7 81.5,228.2 83.3,232.5C85.1,236.8 89.2,242.1 91.1,241.2C93.0,240.3 95.5,232.0 94.8,227.1C94.1,222.3 89.4,214.0 87.0,212.0Z M105.2,227.1C104.5,232.0 107.0,240.3 108.9,241.2C110.8,242.1 114.9,236.8 116.7,232.5C118.5,228.2 120.4,218.7 119.8,215.2C119.1,211.8 115.5,210.0 113.0,212.0C110.6,214.0 105.9,222.3 105.2,227.1Z",87.3,225.6],["gluteus_m","M70.1,203.2C68.8,203.6 66.4,208.2 65.6,211.8C64.9,215.4 64.7,223.4 65.6,224.8C66.5,226.2 69.9,223.0 71.2,220.5C72.5,218.0 73.6,212.6 73.5,209.7C73.3,206.8 71.4,202.8 70.1,203.2Z M126.5,209.7C126.4,212.6 127.5,218.0 128.8,220.5C130.1,223.0 133.5,226.2 134.4,224.8C135.3,223.4 135.1,215.4 134.4,211.8C133.6,208.2 131.2,203.6 129.9,203.2C128.6,202.8 126.7,206.8 126.5,209.7Z",69.2,214.0],["quad_rf","M78.4,226.4C76.6,227.2 74.0,239.0 72.3,248.0C70.5,257.0 68.9,270.7 68.0,280.4C67.1,290.2 66.6,299.9 66.9,306.4C67.1,312.8 68.0,320.0 69.6,319.3C71.2,318.6 74.4,310.3 76.4,302.0C78.4,293.8 80.6,279.4 81.7,269.6C82.7,259.9 83.4,250.9 82.9,243.7C82.4,236.5 80.2,225.7 78.4,226.4Z M117.1,243.7C116.6,250.9 117.3,259.9 118.3,269.6C119.4,279.4 121.6,293.8 123.6,302.0C125.6,310.3 128.8,318.6 130.4,319.3C132.0,320.0 132.9,312.8 133.1,306.4C133.4,299.9 132.9,290.2 132.0,280.4C131.1,270.7 129.5,257.0 127.7,248.0C126.0,239.0 123.4,227.2 121.6,226.4C119.8,225.7 117.6,236.5 117.1,243.7Z",75.6,265],["quad_vl","M70.4,228.5C68.8,229.2 64.6,239.3 62.3,247.9C60.1,256.6 58.0,269.7 56.9,280.3C55.9,290.9 55.5,304.1 56.2,311.6C56.8,319.2 59.6,327.3 61.1,325.7C62.6,324.1 64.1,311.3 65.3,301.9C66.6,292.6 67.3,279.2 68.4,269.5C69.4,259.8 71.5,250.4 71.8,243.6C72.2,236.8 72.0,227.8 70.4,228.5Z M128.2,243.6C128.5,250.4 130.6,259.8 131.6,269.5C132.7,279.2 133.4,292.6 134.7,301.9C135.9,311.3 137.4,324.1 138.9,325.7C140.4,327.3 143.2,319.2 143.8,311.6C144.5,304.1 144.1,290.9 143.1,280.3C142.0,269.7 139.9,256.6 137.7,247.9C135.4,239.3 131.2,229.2 129.6,228.5C128.0,227.8 127.8,236.8 128.2,243.6Z",61.4,282],["quad_vm","M81.5,281.2C80.0,281.6 77.2,292.7 75.9,298.5C74.6,304.2 73.6,311.3 73.7,315.8C73.8,320.3 75.3,325.5 76.8,325.5C78.3,325.5 81.3,320.6 82.7,315.8C84.0,310.9 85.3,302.1 85.1,296.3C84.9,290.6 83.1,280.8 81.5,281.2Z M114.9,296.3C114.7,302.1 116.0,310.9 117.3,315.8C118.7,320.6 121.7,325.5 123.2,325.5C124.7,325.5 126.2,320.3 126.3,315.8C126.4,311.3 125.4,304.2 124.1,298.5C122.8,292.7 120.0,281.6 118.5,281.2C116.9,280.8 115.1,290.6 114.9,296.3Z",79.3,305.5],["adduktoren","M88.5,231.7C85.7,232.5 83.5,245.8 82.4,253.3C81.2,260.9 81.0,270.8 81.5,277.1C81.9,283.4 83.4,292.2 85.2,291.1C87.0,290.1 90.0,277.6 92.3,270.6C94.7,263.6 100.0,255.5 99.4,249.0C98.8,242.5 91.4,231.0 88.5,231.7Z M100.6,249.0C100.0,255.5 105.3,263.6 107.7,270.6C110.0,277.6 113.0,290.1 114.8,291.1C116.6,292.2 118.1,283.4 118.5,277.1C119.0,270.8 118.8,260.9 117.6,253.3C116.5,245.8 114.3,232.5 111.5,231.7C108.6,231.0 101.2,242.5 100.6,249.0Z",88.3,262.2],["waden","M71.4,337.2C69.9,338.7 67.9,348.0 66.9,354.5C65.8,361.0 65.1,371.1 65.2,376.1C65.3,381.2 66.1,386.2 67.4,384.8C68.7,383.3 71.6,374.0 73.0,367.5C74.4,361.0 76.1,350.9 75.8,345.9C75.5,340.8 72.8,335.8 71.4,337.2Z M124.2,345.9C123.9,350.9 125.6,361.0 127.0,367.5C128.4,374.0 131.3,383.3 132.6,384.8C133.9,386.2 134.7,381.2 134.8,376.1C134.9,371.1 134.2,361.0 133.1,354.5C132.1,348.0 130.1,338.7 128.6,337.2C127.2,335.8 124.5,340.8 124.2,345.9Z",70.0,361.0],["soleus","M58.3,370.6C57.5,371.0 54.8,386.4 54.2,392.2C53.7,398.0 54.0,405.5 54.8,405.2C55.6,404.8 58.5,395.8 59.1,390.0C59.6,384.3 59.1,370.2 58.3,370.6Z M140.9,390.0C141.5,395.8 144.4,404.8 145.2,405.2C146.0,405.5 146.3,398.0 145.8,392.2C145.2,386.4 142.5,371.0 141.7,370.6C140.9,370.2 140.4,384.3 140.9,390.0Z",56.6,389.5],["schienbein","M63.7,336.2C62.4,336.5 59.6,346.4 58.0,354.5C56.4,362.6 54.7,376.1 54.0,384.8C53.2,393.4 52.9,403.1 53.4,406.4C53.9,409.6 55.8,408.5 57.1,404.2C58.4,399.9 59.9,389.1 61.3,380.5C62.8,371.8 65.7,359.8 66.0,352.4C66.4,345.0 65.0,335.8 63.7,336.2Z M134.0,352.4C134.3,359.8 137.2,371.8 138.7,380.5C140.1,389.1 141.6,399.9 142.9,404.2C144.2,408.5 146.1,409.6 146.6,406.4C147.1,403.1 146.8,393.4 146.0,384.8C145.3,376.1 143.6,362.6 142.0,354.5C140.4,346.4 137.6,336.5 136.3,336.2C135.0,335.8 133.6,345.0 134.0,352.4Z",59.1,374.1]],"back":[["schulter_s","M50.2,82.9C49.2,82.9 46.6,87.5 45.7,91.5C44.7,95.5 44.0,102.7 44.6,106.6C45.1,110.6 47.9,116.0 49.0,115.3C50.2,114.5 50.9,106.3 51.3,102.3C51.7,98.3 51.5,94.7 51.3,91.5C51.1,88.3 51.1,82.9 50.2,82.9Z M148.7,91.5C148.5,94.7 148.3,98.3 148.7,102.3C149.1,106.3 149.8,114.5 151.0,115.3C152.1,116.0 154.9,110.6 155.4,106.6C156.0,102.7 155.3,95.5 154.3,91.5C153.4,87.5 150.8,82.9 149.8,82.9C148.9,82.9 148.9,88.3 148.7,91.5Z",48.7,98.3],["schulter_h","M66.8,81.2C64.7,79.4 59.3,80.9 56.7,82.3C54.1,83.7 51.9,86.3 51.1,89.9C50.4,93.5 50.7,102.1 52.2,103.9C53.7,105.7 57.3,102.5 60.1,100.7C62.9,98.9 67.9,96.3 69.0,93.1C70.2,89.9 68.9,83.0 66.8,81.2Z M131.0,93.1C132.1,96.3 137.1,98.9 139.9,100.7C142.7,102.5 146.3,105.7 147.8,103.9C149.3,102.1 149.6,93.5 148.9,89.9C148.1,86.3 145.9,83.7 143.3,82.3C140.7,80.9 135.3,79.4 133.2,81.2C131.1,83.0 129.8,89.9 131.0,93.1Z",59.3,91.8],["nacken","M99.4,56.8C97.9,53.2 93.8,60.7 90.4,63.3C87.1,65.8 83.3,69.2 79.2,71.9C75.1,74.6 65.1,77.5 65.8,79.5C66.5,81.4 78.1,82.9 83.7,83.8C89.3,84.7 96.8,89.4 99.4,84.9C102.0,80.4 100.9,60.4 99.4,56.8Z M100.6,84.9C103.2,89.4 110.7,84.7 116.3,83.8C121.9,82.9 133.5,81.4 134.2,79.5C134.9,77.5 124.9,74.6 120.8,71.9C116.7,69.2 112.9,65.8 109.6,63.3C106.2,60.7 102.1,53.2 100.6,56.8C99.1,60.4 98.0,80.4 100.6,84.9Z",86.3,73.3],["trapez_mu","M99.4,84.7C98.1,73.3 93.4,83.9 91.7,86.8C90.1,89.7 89.7,95.6 89.5,101.9C89.3,108.2 89.7,117.6 90.6,124.6C91.5,131.6 93.6,139.0 95.1,144.1C96.5,149.1 98.7,164.8 99.4,154.9C100.1,145.0 100.7,96.0 99.4,84.7Z M100.6,154.9C101.3,164.8 103.5,149.1 104.9,144.1C106.4,139.0 108.5,131.6 109.4,124.6C110.3,117.6 110.7,108.2 110.5,101.9C110.3,95.6 109.9,89.7 108.3,86.8C106.6,83.9 101.9,73.3 100.6,84.7C99.3,96.0 99.9,145.0 100.6,154.9Z",94.3,116.2],["rhomboiden","M89.5,88.8C88.2,86.7 82.6,88.6 80.6,91.0C78.5,93.3 76.8,98.4 77.2,102.9C77.6,107.4 80.7,114.6 82.8,118.0C84.9,121.4 88.6,125.7 89.5,123.4C90.5,121.0 88.4,109.7 88.4,103.9C88.4,98.2 90.8,91.0 89.5,88.8Z M111.6,103.9C111.6,109.7 109.5,121.0 110.5,123.4C111.4,125.7 115.1,121.4 117.2,118.0C119.3,114.6 122.4,107.4 122.8,102.9C123.2,98.4 121.5,93.3 119.4,91.0C117.4,88.6 111.8,86.7 110.5,88.8C109.2,91.0 111.6,98.2 111.6,103.9Z",84.7,104.7],["rotatoren","M76.4,94.2C74.8,92.9 69.7,94.2 67.5,96.3C65.2,98.5 62.6,103.9 63.0,107.1C63.4,110.4 66.9,114.5 69.7,115.8C72.5,117.0 78.5,116.7 79.8,114.7C81.1,112.7 78.1,107.3 77.6,103.9C77.0,100.5 78.1,95.4 76.4,94.2Z M122.4,103.9C121.9,107.3 118.9,112.7 120.2,114.7C121.5,116.7 127.5,117.0 130.3,115.8C133.1,114.5 136.6,110.4 137.0,107.1C137.4,103.9 134.8,98.5 132.5,96.3C130.3,94.2 125.2,92.9 123.6,94.2C121.9,95.4 123.0,100.5 122.4,103.9Z",72.3,105.3],["teres","M70.1,117.6C67.2,117.2 63.8,117.9 62.3,119.7C60.8,121.5 59.9,126.6 61.2,128.4C62.5,130.2 67.0,131.6 70.1,130.5C73.3,129.4 80.2,124.0 80.2,121.9C80.2,119.7 73.1,117.9 70.1,117.6Z M119.8,121.9C119.8,124.0 126.7,129.4 129.9,130.5C133.0,131.6 137.5,130.2 138.8,128.4C140.1,126.6 139.2,121.5 137.7,119.7C136.2,117.9 132.8,117.2 129.9,117.6C126.9,117.9 119.8,119.7 119.8,121.9Z",68.8,123.6],["latissimus","M81.2,118.0C77.1,115.1 69.8,122.5 66.6,127.7C63.5,132.9 62.0,141.8 62.2,149.3C62.3,156.9 65.0,166.6 67.8,173.1C70.6,179.6 74.8,184.4 79.0,188.2C83.1,192.0 89.8,198.6 92.4,195.8C95.0,192.9 94.8,179.4 94.6,170.9C94.4,162.5 93.5,153.8 91.3,145.0C89.0,136.2 85.3,120.9 81.2,118.0Z M108.7,145.0C106.5,153.8 105.6,162.5 105.4,170.9C105.2,179.4 105.0,192.9 107.6,195.8C110.2,198.6 116.9,192.0 121.0,188.2C125.2,184.4 129.4,179.6 132.2,173.1C135.0,166.6 137.7,156.9 137.8,149.3C138.0,141.8 136.5,132.9 133.4,127.7C130.2,122.5 122.9,115.1 118.8,118.0C114.7,120.9 111.0,136.2 108.7,145.0Z",79.4,158.5],["ruecken_u","M98.4,150.9C97.5,139.7 94.1,145.7 92.8,149.8C91.5,153.9 90.8,166.5 90.6,175.7C90.4,184.9 90.4,198.0 91.7,204.9C93.0,211.7 97.3,225.8 98.4,216.8C99.6,207.8 99.4,162.0 98.4,150.9Z M101.6,216.8C102.7,225.8 107.0,211.7 108.3,204.9C109.6,198.0 109.6,184.9 109.4,175.7C109.2,166.5 108.5,153.9 107.2,149.8C105.9,145.7 102.5,139.7 101.6,150.9C100.6,162.0 100.4,207.8 101.6,216.8Z",94.4,179.6],["ua_strecker","M48.6,164.7C46.6,166.1 44.2,172.2 41.9,178.7C39.7,185.2 36.9,195.6 35.2,203.6C33.5,211.5 31.7,221.5 31.8,226.2C32.0,230.9 34.5,234.7 36.3,231.6C38.2,228.6 40.8,215.4 43.0,207.9C45.3,200.3 47.9,192.6 49.8,186.3C51.6,180.0 54.4,173.7 54.2,170.1C54.1,166.5 50.7,163.2 48.6,164.7Z M145.8,170.1C145.6,173.7 148.4,180.0 150.2,186.3C152.1,192.6 154.7,200.3 157.0,207.9C159.2,215.4 161.8,228.6 163.7,231.6C165.5,234.7 168.0,230.9 168.2,226.2C168.3,221.5 166.5,211.5 164.8,203.6C163.1,195.6 160.3,185.2 158.1,178.7C155.8,172.2 153.4,166.1 151.4,164.7C149.3,163.2 145.9,166.5 145.8,170.1Z",42.6,196.1],["trizeps_l","M59.1,104.2C57.8,103.7 55.4,110.7 54.6,116.1C53.9,121.5 54.2,130.3 54.6,136.6C55.0,142.9 55.7,153.2 56.9,153.9C58.0,154.6 60.4,146.7 61.3,140.9C62.3,135.2 62.8,125.4 62.5,119.3C62.1,113.2 60.4,104.7 59.1,104.2Z M137.5,119.3C137.2,125.4 137.7,135.2 138.7,140.9C139.6,146.7 142.0,154.6 143.1,153.9C144.3,153.2 145.0,142.9 145.4,136.6C145.8,130.3 146.1,121.5 145.4,116.1C144.6,110.7 142.2,103.7 140.9,104.2C139.6,104.7 137.9,113.2 137.5,119.3Z",58.2,128.5],["trizeps_s","M51.1,108.2C50.0,109.6 47.8,117.4 46.6,123.3C45.5,129.2 44.2,137.9 44.4,143.8C44.6,149.8 46.3,157.7 47.8,158.9C49.3,160.2 52.4,156.2 53.4,151.4C54.3,146.5 53.4,135.9 53.4,129.8C53.4,123.7 53.7,118.3 53.4,114.7C53.0,111.1 52.2,106.7 51.1,108.2Z M146.6,114.7C146.3,118.3 146.6,123.7 146.6,129.8C146.6,135.9 145.7,146.5 146.6,151.4C147.6,156.2 150.7,160.2 152.2,158.9C153.7,157.7 155.4,149.8 155.6,143.8C155.8,137.9 154.5,129.2 153.4,123.3C152.2,117.4 150.0,109.6 148.9,108.2C147.8,106.7 147.0,111.1 146.6,114.7Z",50.0,132.9],["bauch_s","M65.8,174.8C64.7,175.8 63.4,187.0 63.5,192.0C63.7,197.1 65.4,203.6 66.9,205.0C68.4,206.4 71.9,203.9 72.5,200.7C73.1,197.4 71.4,189.9 70.3,185.6C69.1,181.2 66.9,173.7 65.8,174.8Z M129.7,185.6C128.6,189.9 126.9,197.4 127.5,200.7C128.1,203.9 131.6,206.4 133.1,205.0C134.6,203.6 136.3,197.1 136.5,192.0C136.6,187.0 135.3,175.8 134.2,174.8C133.1,173.7 130.9,181.2 129.7,185.6Z",67.8,191.6],["gluteus_m","M71.6,204.2C68.3,205.3 66.0,208.0 64.9,211.8C63.8,215.6 63.1,224.4 64.9,226.9C66.8,229.4 72.4,229.1 76.1,226.9C79.9,224.7 85.8,217.5 87.3,213.9C88.8,210.3 87.7,206.9 85.1,205.3C82.5,203.7 75.0,203.1 71.6,204.2Z M114.9,205.3C112.3,206.9 111.2,210.3 112.7,213.9C114.2,217.5 120.1,224.7 123.9,226.9C127.6,229.1 133.2,229.4 135.1,226.9C136.9,224.4 136.2,215.6 135.1,211.8C134.0,208.0 131.7,205.3 128.4,204.2C125.0,203.1 117.5,203.7 114.9,205.3Z",75.0,214.8],["gluteus","M87.6,213.0C83.4,213.5 77.9,222.0 74.2,225.9C70.5,229.9 66.9,231.5 65.3,236.7C63.8,242.0 62.5,252.4 64.9,257.3C67.2,262.1 73.7,265.5 79.4,265.9C85.2,266.3 96.1,266.6 99.4,259.4C102.7,252.2 101.4,230.4 99.4,222.7C97.4,215.0 91.8,212.4 87.6,213.0Z M100.6,222.7C98.6,230.4 97.3,252.2 100.6,259.4C103.9,266.6 114.8,266.3 120.6,265.9C126.3,265.5 132.8,262.1 135.1,257.3C137.5,252.4 136.2,242.0 134.7,236.7C133.1,231.5 129.5,229.9 125.8,225.9C122.1,222.0 116.6,213.5 112.4,213.0C108.2,212.4 102.6,215.0 100.6,222.7Z",81.8,240.1],["quad_vl","M62.4,260.0C61.8,256.7 58.3,273.6 57.2,281.6C56.2,289.5 55.6,304.2 56.1,307.5C56.6,310.7 59.3,308.9 60.3,301.0C61.4,293.1 62.9,263.2 62.4,260.0Z M139.7,301.0C140.7,308.9 143.4,310.7 143.9,307.5C144.4,304.2 143.8,289.5 142.8,281.6C141.7,273.6 138.2,256.7 137.6,260.0C137.1,263.2 138.6,293.1 139.7,301.0Z",59.0,287.5],["adduktoren","M93.4,260.7C92.8,258.5 89.3,268.2 88.2,273.6C87.1,279.0 86.3,290.9 86.9,293.1C87.4,295.2 90.6,292.0 91.7,286.6C92.8,281.2 93.9,262.8 93.4,260.7Z M108.3,286.6C109.4,292.0 112.6,295.2 113.1,293.1C113.7,290.9 112.9,279.0 111.8,273.6C110.7,268.2 107.2,258.5 106.6,260.7C106.1,262.8 107.2,281.2 108.3,286.6Z",90.0,278.5],["hams_a","M66.7,262.7C64.5,264.7 62.1,274.1 60.8,281.1C59.5,288.1 58.5,298.0 58.9,304.8C59.3,311.7 61.6,319.8 63.3,322.1C65.0,324.5 68.2,323.4 69.3,318.9C70.5,314.4 69.5,303.4 70.2,295.1C70.9,286.8 74.2,274.6 73.6,269.2C73.0,263.8 68.8,260.7 66.7,262.7Z M126.4,269.2C125.8,274.6 129.1,286.8 129.8,295.1C130.5,303.4 129.5,314.4 130.7,318.9C131.8,323.4 135.0,324.5 136.7,322.1C138.4,319.8 140.7,311.7 141.1,304.8C141.5,298.0 140.5,288.1 139.2,281.1C137.9,274.1 135.5,264.7 133.3,262.7C131.2,260.7 127.0,263.8 126.4,269.2Z",66.1,293.4],["hams_i","M76.8,266.2C74.5,270.5 74.3,282.0 73.7,290.0C73.0,297.9 72.0,308.1 72.8,313.7C73.5,319.3 76.3,325.6 78.3,323.4C80.2,321.3 82.6,308.9 84.6,300.8C86.6,292.7 89.8,281.0 90.2,274.8C90.7,268.7 89.5,265.5 87.2,264.0C85.0,262.6 79.1,261.9 76.8,266.2Z M112.8,264.0C110.5,265.5 109.3,268.7 109.8,274.8C110.2,281.0 113.4,292.7 115.4,300.8C117.4,308.9 119.8,321.3 121.7,323.4C123.7,325.6 126.5,319.3 127.2,313.7C128.0,308.1 127.0,297.9 126.3,290.0C125.7,282.0 125.5,270.5 123.2,266.2C120.9,261.9 115.0,262.6 112.8,264.0Z",80.5,290.4],["waden","M58.8,332.4C56.6,334.6 55.1,343.4 54.2,349.7C53.4,356.0 52.9,365.5 53.8,370.2C54.7,374.9 57.8,380.1 59.6,377.8C61.4,375.4 63.4,363.0 64.6,356.2C65.9,349.3 68.2,340.7 67.2,336.7C66.2,332.8 61.0,330.3 58.8,332.4Z M132.8,336.7C131.8,340.7 134.1,349.3 135.4,356.2C136.6,363.0 138.6,375.4 140.4,377.8C142.2,380.1 145.3,374.9 146.2,370.2C147.1,365.5 146.6,356.0 145.8,349.7C144.9,343.4 143.4,334.6 141.2,332.4C139.0,330.3 133.8,332.8 132.8,336.7Z M68.4,334.6C66.8,337.8 66.1,349.3 65.6,356.2C65.0,363.0 64.1,373.1 65.2,375.6C66.4,378.1 70.6,375.6 72.5,371.3C74.4,367.0 76.0,355.4 76.4,349.7C76.8,343.9 76.2,339.2 74.9,336.7C73.5,334.2 69.9,331.3 68.4,334.6Z M125.1,336.7C123.8,339.2 123.2,343.9 123.6,349.7C124.0,355.4 125.6,367.0 127.5,371.3C129.4,375.6 133.6,378.1 134.8,375.6C135.9,373.1 135.0,363.0 134.4,356.2C133.9,349.3 133.2,337.8 131.6,334.6C130.1,331.3 126.5,334.2 125.1,336.7Z",59.7,353.8],["soleus","M53.6,368.6C51.9,370.2 50.7,385.2 50.7,391.3C50.6,397.4 51.3,403.0 53.3,405.3C55.2,407.7 59.6,408.2 62.2,405.3C64.8,402.4 67.5,393.4 68.9,388.0C70.4,382.6 72.3,374.0 71.0,372.9C69.6,371.8 63.8,382.3 60.9,381.6C58.0,380.8 55.3,367.0 53.6,368.6Z M139.1,381.6C136.2,382.3 130.4,371.8 129.0,372.9C127.7,374.0 129.6,382.6 131.1,388.0C132.5,393.4 135.2,402.4 137.8,405.3C140.4,408.2 144.8,407.7 146.7,405.3C148.7,403.0 149.4,397.4 149.3,391.3C149.3,385.2 148.1,370.2 146.4,368.6C144.7,367.0 142.0,380.8 139.1,381.6Z",60.1,387.6]],"right":{"f":["adduktoren","brachialis","brachiorad","gluteus_m","hams_i","nacken","quad_vm","rhomboiden","schulter_s","serratus","soleus","teres","trizeps_s","waden"],"b":["brachialis","brachiorad","gluteus_m","hams_i","quad_vl","quad_vm","rhomboiden","schulter_s","soleus","teres","trizeps_s"]},"groups":{"Brust":["brust_o","brust_u","serratus"],"Schulter":["schulter_v","schulter_s","schulter_h","rotatoren","nacken"],"Rücken":["trapez_mu","rhomboiden","teres","latissimus","ruecken_u"],"Arme":["bizeps","brachialis","brachiorad","ua_beuger","ua_strecker","trizeps_l","trizeps_s"],"Bauch":["bauch","bauch_s","hueftbeuger"],"Beine":["gluteus","gluteus_m","quad_rf","quad_vl","quad_vm","adduktoren","hams_a","hams_i","waden","soleus","schienbein"]}};
const EX_LIB = [["bankdruecken","Bankdrücken","kg","brust_u,brust_o","schulter_v,trizeps_s,trizeps_l"],["kh-bankdruecken","Bankdrücken (Kurzhantel)","kg","brust_u","brust_o,schulter_v,trizeps_s,trizeps_l"],["schraegbank","Schrägbankdrücken","kg","brust_o","brust_u,schulter_v,trizeps_s"],["lh-schraegbank","Schrägbankdrücken (Langhantel)","kg","brust_o","brust_u,schulter_v,trizeps_s,trizeps_l"],["negativbank","Negativbankdrücken","kg","brust_u","trizeps_s,trizeps_l,schulter_v"],["brustpresse","Brustpresse","kg","brust_u","brust_o,schulter_v,trizeps_s"],["dips","Dips","bw","brust_u,trizeps_l,trizeps_s","brust_o,schulter_v"],["liegestuetze","Liegestütze","bw","brust_u","brust_o,schulter_v,trizeps_s,trizeps_l,serratus,bauch"],["kabelflys","Flys","kg","brust_u,brust_o","schulter_v"],["butterfly","Butterfly","kg","brust_u","brust_o,schulter_v"],["kh-flys","Kurzhantel-Flys","kg","brust_u","brust_o,schulter_v"],["pullover","Pullover","kg","latissimus,brust_u","teres,trizeps_l,serratus"],["ueberkopf-trizeps","Überkopf-Trizepsstrecken","kg","trizeps_l","trizeps_s"],["trizeps-seil","Trizepsdrücken","kg","trizeps_s,trizeps_l",""],["trizeps-stange","Trizepsdrücken mit Stange","kg","trizeps_s","trizeps_l"],["french-press","French Press","kg","trizeps_l,trizeps_s",""],["enges-bankdruecken","Enges Bankdrücken","kg","trizeps_s,trizeps_l","brust_u,schulter_v"],["bankdips","Bankdips","bw","trizeps_s,trizeps_l","schulter_v,brust_u"],["kickbacks","Trizeps-Kickbacks","kg","trizeps_l,trizeps_s","schulter_h"],["schulterdruecken","Schulterdrücken sitzend","kg","schulter_v","schulter_s,trizeps_s,trizeps_l,nacken"],["military-press","Schulterdrücken stehend","kg","schulter_v","schulter_s,trizeps_s,brust_o,nacken,bauch"],["seitheben","Seitheben","kg","schulter_s","schulter_v,nacken"],["seitheben-kabel","Seitheben am Kabel","kg","schulter_s","schulter_v,nacken"],["frontheben","Frontheben","kg","schulter_v","brust_o,schulter_s"],["reverse-flys","Reverse Flys","kg","schulter_h","rhomboiden,trapez_mu,rotatoren"],["rear-delt-rudern","Rear-Delt-Rudern (Brust aufgestützt)","kg","schulter_h,rhomboiden","trapez_mu,latissimus,bizeps,brachialis"],["facepulls","Face Pulls","kg","schulter_h,rotatoren","rhomboiden,trapez_mu,nacken"],["aufrechtes-rudern","Aufrechtes Rudern","kg","schulter_s,nacken","schulter_v,bizeps"],["shrugs","Shrugs","kg","nacken","trapez_mu,ua_beuger"],["klimmzuege","Klimmzüge","bw","latissimus,teres","rhomboiden,trapez_mu,schulter_h,bizeps,brachialis,ua_beuger"],["klimmzuege-eng","Klimmzüge eng (Untergriff)","bw","latissimus,bizeps","teres,brachialis,rhomboiden,trapez_mu"],["latzug","Latzug","kg","latissimus,teres","rhomboiden,trapez_mu,schulter_h,bizeps,brachialis"],["latzug-eng","Latzug eng","kg","latissimus","teres,bizeps,brachialis,rhomboiden"],["lh-rudern","Rudern vorgebeugt","kg","latissimus,rhomboiden,trapez_mu","teres,schulter_h,bizeps,brachialis,ruecken_u,hams_a"],["kh-rudern","Rudern einarmig","kg","latissimus,rhomboiden","teres,trapez_mu,schulter_h,bizeps,brachialis"],["kabelrudern","Kabelrudern sitzend","kg","latissimus,rhomboiden,trapez_mu","teres,schulter_h,bizeps,brachialis,ruecken_u"],["t-bar-rudern","T-Bar-Rudern","kg","rhomboiden,trapez_mu,latissimus","teres,schulter_h,bizeps,ruecken_u"],["maschinenrudern","Rudermaschine","kg","rhomboiden,trapez_mu,latissimus","teres,schulter_h,bizeps"],["kabel-pullover","Pullover mit gestreckten Armen","kg","latissimus","teres,trizeps_l"],["kreuzheben","Kreuzheben","kg","gluteus,ruecken_u,hams_a,hams_i","quad_vl,quad_vm,quad_rf,adduktoren,nacken,trapez_mu,ua_beuger"],["hyperextensions","Hyperextensions","bw","ruecken_u","gluteus,hams_a,hams_i"],["sz-curls","Bizeps-Curls","kg","bizeps","brachialis,brachiorad"],["kh-curls","Kurzhantel-Curls","kg","bizeps","brachialis,brachiorad"],["hammer-curls","Hammer-Curls","kg","brachialis,brachiorad","bizeps"],["schraegbank-curls","Schrägbank-Curls","kg","bizeps","brachialis"],["konzentrationscurls","Konzentrationscurls","kg","bizeps","brachialis"],["kabel-curls","Bizeps-Curls am Kabel","kg","bizeps","brachialis,brachiorad"],["scott-curls","Scott-Curls","kg","bizeps,brachialis","brachiorad"],["reverse-curls","Reverse Curls","kg","brachiorad,brachialis","ua_strecker,bizeps"],["handgelenk-curls","Handgelenk-Curls","kg","ua_beuger",""],["kniebeugen","Kniebeugen","kg","quad_rf,quad_vl,quad_vm,gluteus","adduktoren,hams_a,hams_i,ruecken_u,soleus"],["frontkniebeugen","Frontkniebeugen","kg","quad_vl,quad_vm,quad_rf","gluteus,adduktoren,ruecken_u,bauch"],["goblet-squat","Goblet Squat","kg","quad_vl,quad_vm,quad_rf,gluteus","adduktoren,bauch"],["beinpresse","Beinpresse","kg","quad_vl,quad_vm,quad_rf,gluteus","adduktoren,hams_a,soleus"],["hackenschmidt","Hackenschmidt-Kniebeugen","kg","quad_vl,quad_vm,quad_rf","gluteus,adduktoren"],["ausfallschritte","Ausfallschritte","kg","quad_vl,quad_vm,quad_rf,gluteus","adduktoren,gluteus_m,hams_a,soleus"],["bulgarian","Bulgarische Split Squats","kg","quad_vl,quad_vm,gluteus","quad_rf,adduktoren,gluteus_m,hams_a"],["step-ups","Step-ups","kg","quad_vl,quad_vm,gluteus","quad_rf,gluteus_m,hams_a"],["beinstrecker","Beinstrecker","kg","quad_rf,quad_vl,quad_vm",""],["rdl","Rumänisches Kreuzheben","kg","hams_a,hams_i,gluteus","ruecken_u,adduktoren,ua_beuger,nacken"],["beinbeuger","Beinbeuger liegend","kg","hams_a,hams_i","waden"],["beinbeuger-sitzend","Beinbeuger sitzend","kg","hams_a,hams_i","waden"],["hip-thrust","Hip Thrust","kg","gluteus","hams_a,hams_i,quad_vl,gluteus_m,adduktoren"],["abduktoren","Abduktoren","kg","gluteus_m","gluteus"],["adduktoren","Adduktoren","kg","adduktoren",""],["wadenheben","Wadenheben stehend","kg","waden","soleus"],["wadenheben-sitzend","Wadenheben sitzend","kg","soleus","waden"],["tibialis","Tibialis heben","bw","schienbein",""],["beinheben","Hängendes Beinheben","bw","hueftbeuger,bauch","bauch_s,quad_rf,ua_beuger"],["knieheben","Hängendes Knieheben","bw","hueftbeuger,bauch","bauch_s"],["plank","Plank","time","bauch","bauch_s,schulter_v,gluteus,quad_rf"],["seitstuetz","Seitstütz","time","bauch_s","gluteus_m,bauch"],["crunches","Crunches","bw","bauch","bauch_s"],["kabel-crunch","Kabel-Crunch","kg","bauch","bauch_s"],["russian-twist","Russian Twist","bw","bauch_s","bauch,hueftbeuger"],["ab-wheel","Ab Wheel Rollout","bw","bauch","bauch_s,latissimus,schulter_v,hueftbeuger"],["pallof","Pallof Press","kg","bauch_s","bauch"],["holzhacker","Holzhacker","kg","bauch_s","bauch,schulter_v"],["burpees","Burpees","tr","quad_vl,quad_vm,brust_u,schulter_v,bauch","gluteus,trizeps_l,quad_rf,waden"],["mountain-climbers","Mountain Climbers","tr","bauch,hueftbeuger","schulter_v,brust_u,quad_rf"],["jumping-jacks","Jumping Jacks","tr","waden,schulter_s","gluteus_m,adduktoren,soleus"],["bear-crawl","Bear Crawl","tr","schulter_v,bauch","quad_vl,trizeps_l,brust_u"],["seilspringen","Seilspringen","time","waden,soleus","quad_vl,schulter_v,ua_beuger"],["kb-swings","Kettlebell Swings","kg","gluteus,hams_a,hams_i","ruecken_u,schulter_v,bauch"],["laufband","Laufband","ca","","quad_vl,quad_vm,gluteus,hams_a,waden"],["rad","Fahrrad-Ergometer","ca","","quad_vl,quad_vm,quad_rf,gluteus,waden"],["rudergeraet","Rudergerät","ca","","latissimus,rhomboiden,quad_vl,gluteus,bizeps"],["crosstrainer","Crosstrainer","ca","","quad_vl,gluteus,schulter_v,latissimus"],["stepper","Stepper","ca","","gluteus,quad_vl,waden"]];
const TONE_HEX = { y: '#fff200', m: '#ec008c', c: '#00aeef', g: '#3fd16b', r: '#ff4d3d', v: '#9b7bff' };
const normName = s => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9äöüß]+/g, ' ').trim();
EX_LIB.push(
  ['beinheben-stuetz', 'Beinheben im Stütz', 'bw', 'hueftbeuger,bauch', 'bauch_s,quad_rf,trizeps_l'],
  ['knieheben-stuetz', 'Knieheben im Stütz', 'bw', 'hueftbeuger,bauch', 'bauch_s,trizeps_l'],
  ['l-sit', 'L-Sit an der Dipstation', 'time', 'hueftbeuger,bauch', 'quad_rf,bauch_s,trizeps_l,latissimus,trapez_mu'],
  ['knie-liegestuetze', 'Knie-Liegestütze', 'bw', 'brust_u', 'brust_o,schulter_v,trizeps_s,trizeps_l'],
  ['schraege-liegestuetze', 'Schräge Liegestütze (Hände erhöht)', 'bw', 'brust_u', 'brust_o,schulter_v,trizeps_s'],
  ['erhoehte-liegestuetze', 'Liegestütze mit erhöhten Füßen', 'bw', 'brust_o', 'brust_u,schulter_v,trizeps_s,trizeps_l'],
  ['diamant-liegestuetze', 'Diamant-Liegestütze', 'bw', 'trizeps_s,trizeps_l', 'brust_u,schulter_v'],
  ['pike-liegestuetze', 'Pike-Liegestütze', 'bw', 'schulter_v', 'trizeps_s,trizeps_l,schulter_s,brust_o'],
  ['rudern-koerper', 'Rudern am Körper (Australian Pull-ups)', 'bw', 'latissimus,rhomboiden', 'trapez_mu,schulter_h,bizeps,brachialis'],
  ['kniebeuge-bw', 'Kniebeuge ohne Gewicht', 'bw', 'quad_vl,quad_vm', 'gluteus,adduktoren'],
  ['sprungkniebeugen', 'Sprungkniebeugen', 'bw', 'quad_vl,quad_vm,gluteus', 'waden,quad_rf'],
  ['glute-bridge', 'Glute Bridge', 'bw', 'gluteus', 'hams_a,hams_i,ruecken_u'],
  // 3.9.9.3: leichtere und schwerere Varianten der Halteübungen (Stufen in VAR_NEXT)
  ['plank-knie', 'Plank auf den Knien', 'time', 'bauch', 'bauch_s,schulter_v'],
  ['plank-bein', 'Plank mit gehobenem Bein', 'time', 'bauch', 'bauch_s,gluteus,schulter_v'],
  ['plank-diagonal', 'Bird-Dog-Plank (Arm und Bein diagonal)', 'time', 'bauch,bauch_s', 'gluteus,schulter_v,ruecken_u'],
  ['plank-erhoeht', 'Plank mit erhöhten Füßen', 'time', 'bauch', 'bauch_s,schulter_v,quad_rf'],
  ['seitstuetz-knie', 'Seitstütz auf den Knien', 'time', 'bauch_s', 'gluteus_m'],
  ['seitstuetz-stern', 'Seitstütz mit gehobenem Bein (Stern)', 'time', 'bauch_s,gluteus_m', 'bauch'],
  ['seitstuetz-erhoeht', 'Seitstütz mit erhöhten Füßen', 'time', 'bauch_s', 'gluteus_m,bauch,adduktoren'],
  ['seitstuetz-hueftheben', 'Seitstütz mit Hüftheben', 'bw', 'bauch_s', 'gluteus_m,bauch'],
  ['copenhagen', 'Copenhagen Plank', 'time', 'adduktoren,bauch_s', 'gluteus_m,bauch'],
  ['tuck-sit', 'Tuck-Sit an der Dipstation', 'time', 'hueftbeuger,bauch', 'bauch_s,trizeps_l,trapez_mu'],
  ['l-sit-einbein', 'L-Sit einbeinig', 'time', 'hueftbeuger,bauch', 'quad_rf,bauch_s,trizeps_l,trapez_mu'],
  ['v-sit', 'V-Sit an der Dipstation', 'time', 'hueftbeuger,bauch', 'quad_rf,bauch_s,trizeps_l,latissimus,trapez_mu']
);
// 3.9.9.3: nächste Stufe einer Halteübung, angeboten am oberen Ende der Spanne (lieber schwerer als länger halten)
const VAR_NEXT = { 'plank-knie': 'plank', plank: 'plank-bein', 'plank-bein': 'plank-diagonal', 'plank-diagonal': 'plank-erhoeht',
  'seitstuetz-knie': 'seitstuetz', seitstuetz: 'seitstuetz-stern', 'seitstuetz-stern': 'seitstuetz-erhoeht', 'seitstuetz-erhoeht': 'copenhagen',
  'tuck-sit': 'l-sit-einbein', 'l-sit-einbein': 'l-sit', 'l-sit': 'v-sit' };
const VAR_PREV = Object.fromEntries(Object.entries(VAR_NEXT).map(([a, b]) => [b, a]));
const VAR_CUE = {
  'plank-knie': 'Wie die Plank, aber auf den Knien. Knie, Hüfte und Schultern in einer Linie.',
  'plank-bein': 'Plank, ein Bein gestreckt eine Handbreit anheben, Hüfte bleibt gerade. Zur Hälfte das Bein wechseln.',
  'plank-diagonal': 'Plank, einen Arm nach vorne und das andere Bein nach hinten strecken. Becken ruhig halten. Zur Hälfte die Seite wechseln.',
  'plank-erhoeht': 'Plank mit den Füßen auf einer Bank oder Box. Bauch und Po fest, kein Hohlkreuz.',
  'seitstuetz-knie': 'Seitstütz auf Unterarm und Knien, Knie gebeugt. Hüfte hoch, Körper in einer Linie.',
  'seitstuetz-stern': 'Seitstütz, das obere Bein gestreckt anheben und halten. Hüfte nicht absinken lassen.',
  'seitstuetz-erhoeht': 'Seitstütz mit den Füßen auf einer Bank. Unterarm unter der Schulter.',
  'seitstuetz-hueftheben': 'Aus dem Seitstütz die Hüfte langsam absenken und wieder anheben. Wiederholungen je Seite.',
  copenhagen: 'Seitstütz, das obere Bein liegt auf der Bank (Knie oder Fuß), das untere Bein hängt frei oder wird angehoben. Kräftigt die Adduktoren.',
  'tuck-sit': 'Im Stütz an der Dipstation die Knie zur Brust ziehen und halten. Schultern nach unten drücken.',
  'l-sit-einbein': 'Im Stütz ein Bein gestreckt nach vorne, das andere angehockt. Zur Hälfte wechseln.',
  'v-sit': 'Wie der L-Sit, die gestreckten Beine aber höher als die Hüfte anheben.'
};
// 3.9.3: Namen bis 3.9.2. Wer eine Bibliotheks-Übung nur angepasst hat (Ausführung o. Ä.), bekommt trotzdem den neuen Bewegungsnamen.
const LIB_OLD_NAME = {"bankdruecken": "Bankdrücken (Langhantel)", "schraegbank": "Schrägbankdrücken (Kurzhantel, 30°)", "brustpresse": "Brustpresse (Maschine)", "dips": "Dips (Brust-Fokus)", "kabelflys": "Kabelzug-Flys", "butterfly": "Butterfly (Maschine)", "pullover": "Pullover (Kurzhantel)", "ueberkopf-trizeps": "Überkopf-Trizepsstrecken am Kabel", "trizeps-seil": "Trizepsdrücken am Kabel (Seil)", "trizeps-stange": "Trizepsdrücken am Kabel (Stange)", "french-press": "French Press (SZ-Stange)", "schulterdruecken": "Schulterdrücken (Kurzhantel)", "military-press": "Schulterdrücken stehend (Langhantel)", "seitheben": "Seitheben (Kurzhantel)", "facepulls": "Face Pulls am Kabel", "shrugs": "Shrugs (Kurzhantel)", "latzug": "Latzug (breiter Griff)", "latzug-eng": "Latzug eng (neutraler Griff)", "lh-rudern": "Langhantelrudern vorgebeugt", "kh-rudern": "Kurzhantelrudern einarmig", "kabelrudern": "Kabelrudern sitzend (enger Griff)", "kabel-pullover": "Kabel-Pullover (gestreckte Arme)", "sz-curls": "Langhantel-Curls (SZ-Stange)", "hammer-curls": "Hammer-Curls (Kurzhantel)", "scott-curls": "Scott-Curls (Preacher)", "kniebeugen": "Kniebeugen (Langhantel)", "beinbeuger": "Beinbeuger", "abduktoren": "Abduktoren (Maschine)", "adduktoren": "Adduktoren (Maschine)", "holzhacker": "Holzhacker am Kabel"};
// 3.12: Namen bis 3.11.6 (Griff steht jetzt extra, „Rudermaschine“ trennt vom Rudergerät mit rollendem Sitz)
const LIB_OLD_NAME2 = { latzug: 'Latzug breit', 'trizeps-seil': 'Trizepsdrücken mit Seil', maschinenrudern: 'Rudern an der Maschine' };
const LIB_BY_ID = Object.fromEntries(EX_LIB.map(e => [e[0], e]));
const KOND = new Set(['burpees', 'mountain-climbers', 'jumping-jacks', 'bear-crawl', 'seilspringen', 'kb-swings', 'laufband', 'rad', 'rudergeraet', 'crosstrainer', 'stepper']);   // Gruppe „Kondition“
const TIMED_RANGE = { tr: [30, 45], time: [30, 60] };   // Vorgabe in Sekunden für neue Zeit-Übungen
const LIB_BY_NAME = Object.fromEntries(EX_LIB.map(e => [normName(e[1]), e]));
const csvMus = v => String(v || '').split(',').filter(k => BODY.names[k]);
// Muskeln aus der Bibliothek, passend zu Kennung oder Name der Übung
function libMuscles(id, name) {
  const e = LIB_BY_ID[id] || LIB_BY_NAME[normName(name)];
  return e ? { p: csvMus(e[3]), s: csvMus(e[4]) } : { p: [], s: [] };
}
/* ---------- Bibliothek ----------
   Alle Übungen, gemeinsam für beide. Startbestand aus der App, danach gilt das Blatt „Bibliothek“ der Tabelle
   und jede Änderung aus der App (Log-Eintrag „lib“). Pro Übung gewinnt der neueste Stand. */
// Standard-Sätze und -Spanne für Muskelaufbau (max. 15 Wdh., außer Bauch und Zeit)
const LIB_BIG = new Set(['bankdruecken', 'lh-schraegbank', 'military-press', 'klimmzuege', 'klimmzuege-eng', 'lh-rudern', 't-bar-rudern', 'kreuzheben', 'kniebeugen', 'frontkniebeugen']);
const LIB_MULTI = new Set(['kh-bankdruecken', 'schraegbank', 'negativbank', 'brustpresse', 'dips', 'enges-bankdruecken', 'schulterdruecken', 'latzug', 'latzug-eng', 'kh-rudern', 'kabelrudern', 'maschinenrudern', 'hackenschmidt', 'goblet-squat', 'beinpresse', 'ausfallschritte', 'bulgarian', 'step-ups', 'rdl', 'hip-thrust', 'hyperextensions', 'liegestuetze', 'bankdips', 'aufrechtes-rudern', 'kb-swings', 'knie-liegestuetze', 'schraege-liegestuetze', 'erhoehte-liegestuetze', 'diamant-liegestuetze', 'pike-liegestuetze', 'rudern-koerper', 'kniebeuge-bw', 'glute-bridge', 'sprungkniebeugen']);
const LIB_CORE = new Set(['seitstuetz-hueftheben', 'tibialis', 'beinheben', 'knieheben', 'crunches', 'kabel-crunch', 'russian-twist', 'ab-wheel', 'pallof', 'holzhacker', 'beinheben-stuetz', 'knieheben-stuetz']);
const LIB_SYN = { bankdruecken: 'Bench Press', kniebeugen: 'Squat', kreuzheben: 'Deadlift', klimmzuege: 'Pull-ups', 'klimmzuege-eng': 'Chin-ups', latzug: 'Lat Pulldown', 'beinheben-stuetz': "Captain's Chair", 'rudern-koerper': 'Inverted Row', rdl: 'RDL', 'military-press': 'Overhead Press', 'hip-thrust': 'Glute', 'l-sit': 'L-Sitz', burpees: 'Kondition', 'kb-swings': 'Kettlebell' };
function seedRange(id, type) {
  if (type === 'tr') return [3, 30, 45];
  if (type === 'ca') return [1, 20, 40];   // 3.11: Minuten
  if (type === 'time') return ['l-sit', 'tuck-sit', 'l-sit-einbein', 'v-sit'].includes(id) ? [3, 15, 30] : [3, 30, 60];
  if (LIB_BIG.has(id)) return [4, 6, 10];
  if (LIB_MULTI.has(id)) return [3, 8, 12];
  if (LIB_CORE.has(id)) return [3, 10, 20];
  return [3, 10, 15];
}
/* ---------- 3.10: Ziel und Erfahrung (Konzept Schritt 4, Abschnitt 4+5, freigegeben 21.–24.12.2026) ----------
   Jede Person hat ein persönliches Ziel (Ereignis „aim“). Spanne, Pause, Steigerung, Sätze je Woche und der Analysekern richten
   sich nur danach. Ohne Angabe gilt Muskelaufbau (so rechnete die App bis 3.9.9.5). Jedes Training speichert sein Ziel.
   Spannen und Pausen: ACSM 2009, Schoenfeld et al. 2017/2021, Lopez et al. 2021; Zubehörübungen bleiben bei Kraft 10–15. */
const AIM_KEYS = ['muskel', 'kraft', 'ka', 'aus'];
const AIM_NAME = { muskel: 'Muskelaufbau', kraft: 'Maximalkraft', ka: 'Kraftausdauer', aus: 'Ausdauer' };
const AIM_DESC = { muskel: 'Mehr Muskeln, kräftiger und definierter.', kraft: 'Schwerer heben. Wenige Wiederholungen, längere Pausen.', ka: 'Viele Wiederholungen am Stück schaffen.', aus: 'Länger durchhalten, an Geräten, auf der Matte und beim Cardio.' };
const AIM_FIND = { muskel: 'dein Arbeitsgewicht', kraft: 'dein Arbeitsgewicht für schwere Sätze', ka: 'dein Gewicht für lange Sätze', aus: 'deine Startzeit, dein Gewicht und deine Stufe' };
// Spanne je Klasse [Grundübung, Mehrgelenk, Isolation]. Muskelaufbau nutzt die Spanne aus dem Plan.
// 3.11: Ausdauer eigene Werte: Langhantel-Grundübungen 15–20 Wdh., sonst Gewicht × Zeit (KT_RANGE), Körpergewicht 15–25.
const AIM_RANGE = { kraft: [[3, 6], [6, 10], [10, 15]], ka: [[12, 15], [15, 20], [15, 25]], aus: [[15, 20], [15, 20], [15, 25]] };
// Pausen in Sekunden [Grundübung, Mehrgelenk, Isolation]
const AIM_REST = { muskel: [180, 120, 90], kraft: [240, 150, 90], ka: [90, 60, 60], aus: [60, 45, 45] };
// Sätze je Muskel und Woche: Minimum, Wochenziel groß/klein, Maximum je Training groß/klein (Abschnitt „Sätze je Ziel“, 23.12.)
const AIM_SETS = { muskel: { min: 6, goal: [10, 8], cap: [11, 11] }, kraft: { min: 3, goal: [6, 4], cap: [3, 3] }, ka: { min: 4, goal: [8, 6], cap: [6, 4] }, aus: { min: 2, goal: [4, 3], cap: [3, 2] } };
const EXP_KEYS = ['neu', 'u1', '1-3', '3+'];
const EXP_NAME = { neu: 'Neu dabei', u1: 'unter 1 Jahr', '1-3': '1–3 Jahre', '3+': 'über 3 Jahre' };
const _aimSv = b => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b}</svg>`;
const AIM_ICON = {
  muskel: _aimSv('<path d="M4.5 19.8C3.2 18.6 2.8 16.4 3.3 13.8c.7-3.6 1.9-7.2 3.7-9.9.6-.9 1.6-1.4 2.7-1.4H15c1.5 0 2.6 1.1 2.6 2.5S16.5 7.5 15 7.5h-4.4l.4 5.3c1.4-1 3.2-1.4 5-1.1 3 .5 5.2 2.6 5.2 5 0 2.7-2.6 4.5-6.6 4.5H7.5c-1.2 0-2.3-.5-3-1.4z" fill="currentColor" stroke="none"/>'),
  kraft: _aimSv('<path d="M2 12h20" stroke-width="2.4"/><rect x="3.6" y="4.5" width="3.8" height="15" rx="1.2" fill="currentColor" stroke="none"/><rect x="16.6" y="4.5" width="3.8" height="15" rx="1.2" fill="currentColor" stroke="none"/><rect x="8.2" y="7.2" width="2.6" height="9.6" rx="1" fill="currentColor" stroke="none"/><rect x="13.2" y="7.2" width="2.6" height="9.6" rx="1" fill="currentColor" stroke="none"/>'),
  ka: _aimSv('<path d="M4 11.5v-1A4.5 4.5 0 0 1 8.5 6H16" stroke-width="2.8"/><path d="M15 2.2 20.2 6 15 9.8z" fill="currentColor" stroke="currentColor" stroke-width="1.2"/><path d="M20 12.5v1a4.5 4.5 0 0 1-4.5 4.5H8" stroke-width="2.8"/><path d="M9 14.2 3.8 18 9 21.8z" fill="currentColor" stroke="currentColor" stroke-width="1.2"/>'),
  aus: _aimSv('<path d="M20.8 5.4a5.3 5.3 0 0 0-7.5 0L12 6.7l-1.3-1.3a5.3 5.3 0 0 0-7.5 7.5L12 21.6l8.8-8.7a5.3 5.3 0 0 0 0-7.5z" fill="currentColor" stroke="none"/><path d="M4.5 12.2h3.6l1.7-2.8 2.6 5.2 1.6-2.4h5.5" stroke="#000" stroke-width="1.8"/>')
};
const aimInfo = (p = cfg.me) => (st().aim || {})[p] || null;
const aimOf = (p = cfg.me) => { const a = aimInfo(p); return a && AIM_KEYS.includes(a.aim) ? a.aim : 'muskel'; };
const expOf = (p = cfg.me) => { const a = aimInfo(p); return a && EXP_KEYS.includes(a.exp) ? a.exp : ''; };
// Klasse einer Übung: 0 Grundübung, 1 Mehrgelenk, 2 Isolation (eigene Übungen erben die Klasse ihrer Vorlage)
const exClass = x => { const id = x.tpl || (x.from && x.from.id) || x.id; return LIB_BIG.has(x.id) || LIB_BIG.has(id) ? 0 : LIB_MULTI.has(x.id) || LIB_MULTI.has(id) ? 1 : 2; };
// Übung mit der Spanne des eigenen Ziels. Zeit-, Zeit+Wdh.- und Bauchübungen behalten die Spanne aus dem Plan.
// 3.11: Gewicht × Zeit automatisch bei allen Gewichtsübungen außer Langhantel-Grundübungen und Bauch, je Übung umschaltbar (Ereignis „exmode“)
const ktAuto = x => x.id !== 'rdl' && x.tpl !== 'rdl' && !LIB_BIG.has(x.id) && !LIB_BIG.has(x.tpl) && !LIB_CORE.has(x.id) && !LIB_CORE.has(x.tpl);
const ktMode = (x, p = cfg.me) => ((st().exmode || {})[p] || {})[x.id] || '';
const ktOn = (x, p = cfg.me) => { const m = ktMode(x, p); return m ? m === 't' : ktAuto(x); };
const etype = x => (x.kt ? 'kt' : x.type);   // Art des Eintrags im Verlauf
function aimEx(x, p = cfg.me) {
  const a = aimOf(p), R = AIM_RANGE[a];
  if (x && x.kt) return x;
  if (x && a === 'aus' && x.type === 'kg' && ktOn(x, p)) return { ...x, kt: 1, min: KT_RANGE[0], max: KT_RANGE[1], aimR: a };
  if (!x || !R || !['kg', 'bw'].includes(x.type) || LIB_CORE.has(x.id) || LIB_CORE.has(x.tpl)) return x;
  const [min, max] = R[exClass(x)];
  return x.min === min && x.max === max ? x : { ...x, min, max, aimR: a };
}
const LIB_FIELDS = ['name', 'type', 'p', 's', 'kond', 'sets', 'min', 'max', 'cue', 'video', 'syn', 'hidden', 'del', 'into'];
const LIB_SEED = (() => {
  const cue = {};
  Object.values(DEFAULT_PLAN).forEach(d => d.exercises.forEach(x => { cue[x.id] = x.cue; }));
  const o = {};
  EX_LIB.forEach(e => { const [sets, min, max] = seedRange(e[0], e[2]); o[e[0]] = { id: e[0], name: e[1], type: e[2], p: csvMus(e[3]), s: csvMus(e[4]).filter(k => !csvMus(e[3]).includes(k)), kond: KOND.has(e[0]), sets, min, max, cue: cue[e[0]] || VAR_CUE[e[0]] || '', video: '', syn: LIB_SYN[e[0]] || '', hidden: false, del: false, into: '', ts: '', by: '', seed: true }; });
  return o;
})();
const TYPE_BY_LABEL = Object.fromEntries(Object.entries(TYPE_LABEL).map(([k, v]) => [normName(v), k]));
// Muskelnamen aus dem Blatt (deutsch, lateinisch oder Kennung) → Kennung
const MUS_BY_NAME = (() => { const o = {}; Object.entries(BODY.names).forEach(([k, [de, la]]) => { o[k] = k; o[de.toLowerCase()] = k; o[la.toLowerCase()] = k; }); return o; })();
function cleanLib(x, base) {
  const b = base || {};
  const type = TYPE_LABEL[x.type] ? x.type : (TYPE_LABEL[b.type] ? b.type : 'kg');
  const p = [...new Set((Array.isArray(x.p) ? x.p : b.p || []).filter(k => BODY.names[k]))];
  const sx = [...new Set((Array.isArray(x.s) ? x.s : b.s || []).filter(k => BODY.names[k] && !p.includes(k)))];
  const [ds, dmin, dmax] = seedRange(str(x.id, 64), type);
  const min = int(x.min) || int(b.min) || dmin;
  return {
    id: str(x.id || b.id, 64), name: str(x.name, 80).trim() || b.name || 'Übung', type, p, s: sx, kond: !!(x.kond ?? b.kond),
    sets: Math.min(10, int(x.sets) || int(b.sets) || ds), min, max: Math.max(min, int(x.max) || int(b.max) || dmax),
    cue: str(x.cue ?? b.cue ?? '', 1500), video: safeUrl(x.video ?? b.video), syn: str(x.syn ?? b.syn ?? '', 200),
    hidden: !!(x.hidden ?? b.hidden), del: !!(x.del ?? b.del), into: str(x.into ?? b.into ?? '', 64), ts: str(x.ts || '', 40), by: str(x.by || '', 20), seed: !!LIB_SEED[x.id || b.id],
    owner: x.owner !== undefined ? x.owner || null : b.owner || null, crew: x.crew !== undefined ? x.crew || null : b.crew || null,
    tpl: str(x.tpl ?? b.tpl ?? '', 64)
  };
}
// Zeile aus dem Blatt → Eintrag. Unbekannte Muskelnamen werden übersprungen und als Hinweis gesammelt.
function libFromRow(r, warn) {
  if (!r || typeof r !== 'object') return null;
  const id = str(r.id, 64).trim(); if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  // Namen mit Semikolon (oder Komma) getrennt. „Trizeps, langer Kopf“ enthält selbst ein Komma: dann zwei Teile zusammennehmen.
  const mus = (v, col) => {
    const tk = String(v || '').split(/[,;\n]+/).map(t => t.trim()).filter(Boolean), out = [];
    for (let i = 0; i < tk.length; i++) {
      const two = i + 1 < tk.length && MUS_BY_NAME[(tk[i] + ', ' + tk[i + 1]).toLowerCase()];
      if (two) { out.push(two); i++; continue; }
      const k = MUS_BY_NAME[tk[i].toLowerCase()]; if (k) out.push(k); else warn.push(`${r.name || id}: „${tk[i]}“ (${col})`);
    }
    return out;
  };
  const art = TYPE_BY_LABEL[normName(r.art)] || (TYPE_LABEL[r.art] ? r.art : '');
  if (r.art && !art) warn.push(`${r.name || id}: Art „${r.art}“ unbekannt`);
  const yes = v => v === true || /^(ja|x|true|wahr|1)$/i.test(String(v || '').trim());
  const into = str(r.zusammen, 80).trim();
  return { id, name: str(r.name, 80).trim(), type: art || undefined, p: mus(r.haupt, 'Hauptmuskeln'), s: mus(r.neben, 'Nebenmuskeln'), kond: /kondition/i.test(String(r.gruppe || '')),
    sets: int(r.saetze), min: int(r.von), max: int(r.bis), cue: String(r.ausfuehrung || ''), video: String(r.video || ''), syn: String(r.suche || ''), hidden: yes(r.ausgeblendet), into,
    ts: r.geaendert ? new Date(r.geaendert).toISOString() : '', by: str(r.vonPerson || '', 20), owner: r.owner || null, crew: r.crew || null };
}
// Eintrag → lesbare Zeile fürs Blatt (gleiche Reihenfolge wie die Spalten in Code.gs)
function libRow(L) {
  return [L.id, L.name, TYPE_LABEL[L.type], L.kond ? 'Kondition' : '', L.p.map(k => BODY.names[k][0]).join('; '), L.s.map(k => BODY.names[k][0]).join('; '),
    L.sets, L.min, L.max, L.cue || '', L.video || '', L.syn || '', !!L.hidden, L.into || ''];
}
let libSheet = (() => { try { return JSON.parse(localStorage.getItem('hb.lib.sheet') || 'null'); } catch (e) { return null; } })();
const libTarget = (lib, id) => { let k = id, n = 0; while (lib[k] && lib[k].into && lib[lib[k].into] && n++ < 6) k = lib[k].into; return k; };
function cleanMuscles(m) {
  if (!m || typeof m !== 'object' || (!Array.isArray(m.p) && !Array.isArray(m.s))) return null;
  const p = [...new Set((Array.isArray(m.p) ? m.p : []).filter(k => BODY.names[k]))];
  const s = [...new Set((Array.isArray(m.s) ? m.s : []).filter(k => BODY.names[k] && !p.includes(k)))];
  return { p, s };
}


/* ---------- Muskeln: Darstellung ---------- */
const mixHex = (a, b, t) => { const h = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)); const A = h(a), B2 = h(b); return '#' + A.map((v, i) => Math.round(v * t + B2[i] * (1 - t)).toString(16).padStart(2, '0')).join(''); };
const MUS_BASE = '#505057';
const musOf = x => {
  const lib = _st && _st.lib, L = x && lib && lib[libTarget(lib, x.id)];
  if (L && !L.del) return gripMus(L.id, gripOf(x)) || { p: L.p.slice(), s: L.s.slice() };
  return (x && x.muscles) || (x ? libMuscles(x.id, x.name) : { p: [], s: [] });
};
const musOrder = m => m.p.concat(m.s);
const musSoft = tk => mixHex(TONE_HEX[tk] || '#ffffff', MUS_BASE, 0.45);
// Körper als SVG; Nummern als runde Marken darüber (in % positioniert, skalieren mit)
function bodyFig(view, tk, m, o = {}) {
  const tone = TONE_HEX[tk] || '#ffffff', soft = musSoft(tk), v = view === 'front' ? 'f' : 'b', list = BODY[view === 'front' ? 'front' : 'back'];
  const order = musOrder(m), side = o.side || 'auto', w = o.w || 150, lr = o.lr ?? 9;
  const d = Math.max(14, Math.round(lr * 2 * w / 200)), fs = Math.max(8.5, Math.round(d * 6) / 10);
  const paths = list.map(([k, dd]) => `<path class="m" data-m="${k}" d="${dd}" fill="${m.p.includes(k) ? tone : m.s.includes(k) ? soft : MUS_BASE}"/>`).join('');
  const lines = view === 'front' ? '<path class="ln" d="M86,146H114M85,166H115M86,186H114M100,127V216"/>' : '<path class="ln" d="M100,150V214"/>';
  const labs = o.nums === false ? '' : list.filter(([k]) => order.includes(k) && (o.allLabels || !LABEL_VIEW[k] || LABEL_VIEW[k] === view)).map(([k, , x, y]) => {
    const rx = side === 'right' || (side === 'auto' && BODY.right[v].includes(k)) ? 200 - x : x;
    return `<span class="mlab" style="left:${rx / 2}%;top:${Math.round(y / 4.4 * 100) / 100}%;width:${d}px;height:${d}px;font-size:${fs}px">${order.indexOf(k) + 1}</span>`;
  }).join('');
  return `<div class="bodyfig" style="width:${w}px"><svg viewBox="0 0 200 440" role="img" aria-label="${view === 'front' ? 'Vorderseite' : 'Rückseite'}: ${esc(order.map((k, i) => `${i + 1} ${BODY.names[k][0]}`).join(', ') || 'keine Muskeln')}"><path d="${BODY.sil}" fill="#38383d"/><ellipse cx="100" cy="30" rx="17" ry="22" fill="#38383d"/>${paths}${lines}</svg>${labs}</div>`;
}
// Muskeln, die vorne und hinten zu sehen sind, bekommen ihre Nummer nur auf der Seite, wo sie hauptsächlich liegen
const LABEL_VIEW = { latissimus: 'back', nacken: 'back', schulter_s: 'front', bauch_s: 'front', gluteus_m: 'back', quad_vl: 'front', adduktoren: 'front', waden: 'back', soleus: 'back' };
const FRONT_IDS = new Set(BODY.front.map(f => f[0])), BACK_IDS = new Set(BODY.back.map(f => f[0]));
const bestView = m => { const f = m.p.filter(k => FRONT_IDS.has(k) && !BACK_IDS.has(k)).length, b = m.p.filter(k => BACK_IDS.has(k) && !FRONT_IDS.has(k)).length; return b > f ? 'back' : 'front'; };
function musLegend(m, tk) {
  const order = musOrder(m);
  if (!order.length) return '<div class="small muted">Noch keine Muskeln eingetragen.</div>';
  return `<ol class="mleg">${order.map((k, i) => { const main = m.p.includes(k); return `<li><span class="mnum">${i + 1}</span><span class="mn">${esc(BODY.names[k][0])} <small>${esc(BODY.names[k][1])}</small></span><span class="mrole${main ? ' main' : ''}" style="${main ? `color:${TONE_HEX[tk] || '#fff'}` : ''}">${main ? 'Haupt' : 'Neben'}</span></li>`; }).join('')}</ol>`;
}
const musSwatches = tk => `<div class="msw"><span><i style="background:${TONE_HEX[tk] || '#fff'}"></i>Hauptmuskel</span><span><i style="background:${musSoft(tk)}"></i>Nebenmuskel</span></div>`;
// 3.9.8: Vorne + Hinten als EIN SVG (Zoom über viewBox statt CSS-Skalierung → kein riesiges Bild im Speicher, iOS stürzte ab)
function musPair(m, tk) {
  const tone = TONE_HEX[tk] || '#ffffff', soft = musSoft(tk), order = musOrder(m);
  const fig = view => {
    const v = view === 'front' ? 'f' : 'b', list = BODY[view];
    const paths = list.map(([k, dd]) => `<path class="m" data-m="${k}" d="${dd}" fill="${m.p.includes(k) ? tone : m.s.includes(k) ? soft : MUS_BASE}"/>`).join('');
    const lines = view === 'front' ? '<path class="ln" d="M86,146H114M85,166H115M86,186H114M100,127V216"/>' : '<path class="ln" d="M100,150V214"/>';
    const ox = view === 'front' ? 0 : 210;
    const labs = list.filter(([k]) => order.includes(k) && (!LABEL_VIEW[k] || LABEL_VIEW[k] === view)).map(([k, , x, y]) => {
      const rx = BODY.right[v].includes(k) ? 200 - x : x;
      return `<g class="ml" data-x="${rx + ox}" data-y="${y}" transform="translate(${rx + ox},${y})"><circle r="8.6"/><text dy=".35em">${order.indexOf(k) + 1}</text></g>`;
    }).join('');
    return { g: `<g transform="translate(${ox},0)"><path d="${BODY.sil}" fill="#38383d"/><ellipse cx="100" cy="30" rx="17" ry="22" fill="#38383d"/>${paths}${lines}</g><text class="mey" x="${ox + 100}" y="456">${view === 'front' ? 'VORNE' : 'HINTEN'}</text>`, labs };
  };
  const f = fig('front'), b = fig('back');
  const aria = esc(order.map((k, i) => `${i + 1} ${BODY.names[k][0]}`).join(', '));
  return `<div class="musfigs zs" data-max="4"><svg class="mpair" viewBox="0 0 410 462" data-vb="0 0 410 462" role="img" aria-label="Vorne und hinten: ${aria}">${f.g}${b.g}${f.labs}${b.labs}</svg><button type="button" class="zpl" data-zreset>1,0×</button></div>`;
}
function musBlock(x, tk) {
  const m = musOf(x);
  if (!musOrder(m).length) return `<div class="small muted">Für diese Übung sind noch keine Muskeln hinterlegt. Ergänzen unter Plan → Bibliothek.</div>`;
  return `<div class="musbox">${musPair(m, tk)}
    ${musSwatches(tk)}${musLegend(m, tk)}</div>`;
}
// Übung zu einer Kennung finden (laufendes Training, Builder, Pläne)
function exById(id) {
  if (draft) { const it = draft.items.find(it => it.ex.id === id); if (it) return it.ex; }
  if (builder) for (const d of PD(builder.work)) { const x = builder.work[d].exercises.find(y => y.id === id); if (x) return x; }
  for (const pl of [planOf(cfg.me, 'mine'), planOf(cfg.me), planOf(partner())]) for (const d of PD(pl)) { const x = pl[d].exercises.find(y => y.id === id); if (x) return x; }
  return null;
}
/* Zoom mit zwei Fingern (und Verschieben mit einem Finger, wenn gezoomt). onTap bekommt das angetippte Element. */
function attachZoom(stage, wrap, pill, onTap) {
  let sc = 1, tx = 0, ty = 0, g = null, lastTap = 0;
  const pts = new Map();
  const apply = () => {
    const r = stage.getBoundingClientRect();
    sc = Math.min(4, Math.max(1, sc));
    tx = Math.min(0, Math.max(r.width * (1 - sc), tx)); ty = Math.min(0, Math.max(r.height * (1 - sc), ty));
    wrap.style.transform = `translate(${tx}px,${ty}px) scale(${sc})`;
    if (pill) pill.textContent = sc.toFixed(1).replace('.', ',') + '×';
  };
  const local = e => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  stage.addEventListener('pointerdown', e => {
    pts.set(e.pointerId, local(e)); try { stage.setPointerCapture(e.pointerId); } catch (er) {}
    const a = [...pts.values()];
    if (a.length === 2) g = { d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), s: sc, tx, ty, mx: (a[0].x + a[1].x) / 2, my: (a[0].y + a[1].y) / 2, pinch: true };
    else if (a.length === 1) g = { x: a[0].x, y: a[0].y, tx, ty, t: Date.now(), moved: false, pinch: false, cx: e.clientX, cy: e.clientY };
  });
  stage.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId) || !g) return;
    pts.set(e.pointerId, local(e));
    const a = [...pts.values()];
    if (g.pinch && a.length >= 2) {
      const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), mx = (a[0].x + a[1].x) / 2, my = (a[0].y + a[1].y) / 2;
      const ns = Math.min(4, Math.max(1, g.s * d / g.d));
      tx = mx - (g.mx - g.tx) * ns / g.s; ty = my - (g.my - g.ty) * ns / g.s; sc = ns; apply();
    } else if (!g.pinch && a.length === 1) {
      const dx = a[0].x - g.x, dy = a[0].y - g.y;
      if (Math.abs(dx) + Math.abs(dy) > 8) g.moved = true;
      if (sc > 1 && g.moved) { tx = g.tx + dx; ty = g.ty + dy; apply(); }
    }
  });
  const end = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (g && !g.pinch && !g.moved && e.type === 'pointerup' && Date.now() - g.t < 500) {
      const now = Date.now();
      if (!onTap && now - lastTap < 320) { sc = 1; tx = ty = 0; apply(); }
      lastTap = now;
      if (onTap) onTap(document.elementFromPoint(g.cx, g.cy));
    }
    if (!pts.size) g = null; else if (g && g.pinch) g = null;
  };
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  return { reset: () => { sc = 1; tx = ty = 0; apply(); } };
}
/* Muskel-Editor im Plan-Builder: 1× tippen Haupt, 2× Neben, 3× aus */
let musEd = null;
function openMusEditor() {
  const inp = $('#f-muscles'), host = $('#libform') || $('#exform'); if (!inp || !host) return;
  let m; try { m = cleanMuscles(JSON.parse(inp.value)); } catch (e) { m = null; }
  musEd = { m: m || { p: [], s: [] }, view: bestView(m || { p: [], s: [] }), tk: (LF && LF.tk) || (builder && DAY_TONE[builder.day]) || 'y', q: '' };
  const ov = document.createElement('div');
  ov.className = 'museditor'; ov.id = 'museditor';
  ov.innerHTML = `<div class="me-top"><button type="button" class="linkbtn" data-act="me-cancel">Abbrechen</button><div class="mf-t"><b>Muskeln wählen</b><span class="eyebrow" style="color:${TONE_HEX[musEd.tk]}">${esc(($('#lf-name') || {}).value || 'Neue Übung')}</span></div><button type="button" class="btn small primary" data-act="me-done">Fertig</button></div>
    <div class="mf-ctl"><div class="seg2" role="group" aria-label="Ansicht"><button type="button" data-act="me-side" data-v="front" aria-pressed="true">Vorne</button><button type="button" data-act="me-side" data-v="back" aria-pressed="false">Hinten</button></div><span class="zpill" id="me-z">1,0×</span></div>
    <div class="zstage me-stage" id="me-stage"><div class="zwrap" id="me-wrap"></div></div>
    <div class="msw me-hint"><span><i style="background:${TONE_HEX[musEd.tk]}"></i>1× Haupt</span><span><i style="background:${musSoft(musEd.tk)}"></i>2× Neben</span><span><i style="background:${MUS_BASE}"></i>3× aus</span></div>
    <div class="me-search"><span class="swsearch">${ICON.search}<input class="inp" id="me-q" autocomplete="off" placeholder="Muskel suchen, z. B. Lat, Trizeps, Po" aria-label="Muskel suchen"></span><div id="me-hits" class="chips"></div></div>
    <div id="me-leg" class="me-leg"></div>`;
  ($('#modal') || host).appendChild(ov);
  musEdRender();
  attachZoom($('#me-stage'), $('#me-wrap'), $('#me-z'), el => {
    const k = el && el.closest && el.closest('[data-m]') && el.closest('[data-m]').dataset.m;
    if (k) musCycle(k);
  });
}
function musCycle(k) {
  const m2 = musEd.m;
  if (m2.p.includes(k)) { m2.p = m2.p.filter(y => y !== k); m2.s.push(k); }
  else if (m2.s.includes(k)) m2.s = m2.s.filter(y => y !== k);
  else m2.p.push(k);
  musEdRender();
}
// Muskelsuche: deutsch, lateinisch, Umgangssprache und Gruppen
const MUS_SYN = { lat: ['latissimus'], 'breiter rücken': ['latissimus'], po: ['gluteus', 'gluteus_m'], gesäß: ['gluteus', 'gluteus_m'], hintern: ['gluteus'], sixpack: ['bauch'], 'seitlicher bauch': ['bauch_s'], seite: ['bauch_s', 'serratus'], waden: ['waden', 'soleus'], wade: ['waden', 'soleus'], trizeps: ['trizeps_l', 'trizeps_s'], bizeps: ['bizeps', 'brachialis'], delta: ['schulter_v', 'schulter_s', 'schulter_h'], quadrizeps: ['quad_rf', 'quad_vl', 'quad_vm'], quads: ['quad_rf', 'quad_vl', 'quad_vm'], oberschenkel: ['quad_rf', 'quad_vl', 'quad_vm', 'hams_a', 'hams_i', 'adduktoren'], hamstrings: ['hams_a', 'hams_i'], beinbizeps: ['hams_a', 'hams_i'], unterarm: ['ua_beuger', 'ua_strecker', 'brachiorad'], trapez: ['nacken', 'trapez_mu'], 'unterer rücken': ['ruecken_u'], 'oberer rücken': ['trapez_mu', 'rhomboiden', 'teres'], hüfte: ['hueftbeuger', 'gluteus_m'], abduktoren: ['gluteus_m'], innenschenkel: ['adduktoren'], schienbein: ['schienbein'] };
function musFind(q) {
  q = q.trim().toLowerCase(); if (!q) return [];
  const out = new Set();
  Object.entries(MUS_SYN).forEach(([w, ks]) => { if (w.includes(q) || (q.length >= 3 && q.includes(w))) ks.forEach(k => out.add(k)); });
  Object.entries(BODY.groups).forEach(([g, ks]) => { if (g.toLowerCase().startsWith(q)) ks.forEach(k => out.add(k)); });
  Object.entries(BODY.names).forEach(([k, [de, la]]) => { if (de.toLowerCase().includes(q) || la.toLowerCase().includes(q) || k.includes(q)) out.add(k); });
  return [...out].slice(0, 14);
}
function musHits() {
  const box = $('#me-hits'); if (!box || !musEd) return;
  const ks = musFind(musEd.q || '');
  box.innerHTML = musEd.q && !ks.length ? '<span class="small muted">Kein Muskel gefunden.</span>' : ks.map(k => { const st_ = musEd.m.p.includes(k) ? 'Haupt' : musEd.m.s.includes(k) ? 'Neben' : ''; return `<button type="button" class="pchip ${st_ ? 'mon' : ''}" data-act="me-pick" data-m="${k}" aria-pressed="${!!st_}" style="${st_ === 'Haupt' ? `background:${TONE_HEX[musEd.tk]};color:${musEd.tk === 'm' ? '#fff' : '#000'};border-color:transparent` : st_ === 'Neben' ? `background:${musSoft(musEd.tk)};color:#fff;border-color:transparent` : ''}">${esc(BODY.names[k][0])}${st_ ? ` · ${st_}` : ''}</button>`; }).join('');
}
function musEdRender(flash) {
  $('#me-wrap').innerHTML = `<div class="me-fig">${bodyFig(musEd.view, musEd.tk, musEd.m, { w: 260, lr: 7, allLabels: true })}</div>`;
  $('#me-leg').innerHTML = musLegend(musEd.m, musEd.tk);
  document.querySelectorAll('[data-act="me-side"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === musEd.view)));
  if (flash) document.querySelectorAll(`#me-wrap [data-m="${flash}"]`).forEach(el => el.classList.add('flash'));
  musHits();
}
function musPreview(m, tk) {
  const order = musOrder(m);
  return `<div class="mprev">${bodyFig('front', tk, m, { w: 64, nums: false })}${bodyFig('back', tk, m, { w: 64, nums: false })}
    <span class="mptxt">${order.length ? `<b>Haupt:</b> ${esc(m.p.map(k => BODY.names[k][0]).join(', ') || '–')}<br><b>Neben:</b> ${esc(m.s.map(k => BODY.names[k][0]).join(', ') || '–')}` : '<span class="muted">Noch keine Muskeln. Tippe auf „Muskeln bearbeiten“.</span>'}</span></div>`;
}

/* ---------- Hilfsfunktionen ---------- */
const isEmoji = v => typeof v === 'string' && v.length > 0 && v.length <= 16 && /\p{Extended_Pictographic}/u.test(v) && !/[\s<>&"'`A-Za-z0-9]/.test(v);
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const uid = () => (self.crypto && crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; };
const int = v => { const n = parseInt(String(v ?? ''), 10); return isFinite(n) && n > 0 ? n : 0; };
const fmtN = n => (Math.round(n * 100) / 100).toLocaleString('de-DE');
const fmtIn = n => (n == null || n === '' ? '' : String(Math.round(Math.abs(n) * 100) / 100).replace('.', ','));
const fmtSigned = w => (w > 0 ? '+' : w < 0 ? '−' : '') + fmtU(Math.abs(w));
const fmtDate = iso => new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
const fmtLong = iso => new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const fmtTime = iso => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const gen = p => (/s$/.test(p) ? p + "'" : p + 's');
const partner = () => PEOPLE.find(p => p !== cfg.me);
const others = () => PEOPLE.filter(p => p !== cfg.me);   // alle Gym Buddys (heute nur einer, später mehr)
const sum = a => a.reduce((x, y) => x + y, 0);
const avg = a => (a.length ? sum(a) / a.length : 0);
const roundTo = (v, step) => { const s = step > 0 ? step : 2.5; return Math.round(Math.round(v / s) * s * 100) / 100; };
const stepOf = x => (x.step > 0 ? x.step : 2.5);
// 3.11.1: leichter heißt mindestens eine Stufe leichter (8 kg −10 % wurde vorher wieder auf 8 kg gerundet), nie unter die leere Stange
const lighter = (x, w, f = 0.9) => { const step = stepOf(x), min = isPlated(x) ? baseW(x) : 0; let v = roundTo(w * f, step); if (v >= w) v = r2(w - step); if (v < min) v = min; return v > 0 && v < w ? v : w; };
const lightLab = (x, w, v, pct = 10) => (roundTo(w * (1 - pct / 100), stepOf(x)) === v ? `↓ −${pct} %` : '↓ ' + kgLabel(r2(v - w)));
const lightTxt = (x, w, pct = 10) => (roundTo(w * (1 - pct / 100), stepOf(x)) === lighter(x, w, 1 - pct / 100) ? `−${pct} %` : 'eine Stufe leichter');
// Ohne eigenen Link: YouTube-Suche nach Shorts zur Ausführung (Klammerzusätze wie „(Langhantel)“ bleiben für die Suche weg)
const videoUrl = x => x.video || 'https://www.youtube.com/results?search_query=' + encodeURIComponent(x.name.replace(/\s*\(.*?\)/g, '').trim() + ' Ausführung #shorts');
const pad2 = n => String(n).padStart(2, '0');
const dateKey = v => { const d = new Date(v); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const todayStr = () => dateKey(new Date());
const weekKey = v => { const d = new Date(v); return dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7)); };
const slug = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'uebung';
function relDay(iso) {
  const d = new Date(iso), t = new Date();
  const n = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return n <= 0 ? 'heute' : n === 1 ? 'gestern' : n < 7 ? `vor ${n} Tagen` : fmtDate(iso);
}
function duration(a, b) { const m = Math.max(1, Math.round((new Date(b) - new Date(a)) / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; }
/* ---------- Flammen & Wochenstreak ----------
   Jedes abgeschlossene Training ist eine Flamme seines Tages. Drei Trainings in einer Kalenderwoche (Mo–So) ergeben eine Wochenflamme.
   Die Wochenstreak zählt die Wochen in Folge mit mindestens drei Trainings; die laufende Woche bricht sie erst, wenn sie ohne drei Trainings endet. */
const FLAME = { A: 'flammen/flamme-a.webp', B: 'flammen/flamme-b.webp', C: 'flammen/flamme-c.webp', D: 'flammen/flamme-d.webp', E: 'flammen/flamme-e.webp', F: 'flammen/flamme-f.webp', W: 'flammen/flamme-woche.webp' };
const FLAME_HERO = { A: 'flammen/flamme-hero-a.webp', B: 'flammen/flamme-hero-b.webp', C: 'flammen/flamme-hero-c.webp', D: 'flammen/flamme-hero-d.webp', E: 'flammen/flamme-hero-e.webp', F: 'flammen/flamme-hero-f.webp', W: 'flammen/flamme-hero-woche.webp' };
function weekOf(ts) { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7).getTime(); }
function prevWeek(k) { const d = new Date(k); d.setDate(d.getDate() - 7); return d.getTime(); }
function isoWeek(ts) {
  const d = new Date(ts); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7);
  const w1 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - w1) / 864e5 - 3 + (w1.getDay() + 6) % 7) / 7);
}
function flameStats(p) {
  const ws = st().workouts.filter(w => w.person === p).sort((a, b) => new Date(a.ts) - new Date(b.ts));
  const counts = Object.fromEntries(DAYS.map(d => [d, 0])), perWeek = new Map();
  ws.forEach(w => { counts[w.data.day]++; const k = weekOf(w.ts); if (!perWeek.has(k)) perWeek.set(k, []); perWeek.get(k).push(w); });
  // Wochenflamme: so viele Trainings wie das persönliche Wochenziel dieser Woche (Änderungen gelten ab dem nächsten Montag).
  // Pausentage verkleinern das Ziel anteilig (abgerundet). Ziel 0 ohne Training: Woche eingefroren, zählt nicht und bricht nichts.
  const cur = weekOf(Date.now()), cnt = k => (perWeek.get(k) || []).length;
  const full = k => { const g = effGoal(p, k); return g === 0 ? cnt(k) > 0 : cnt(k) >= g; };
  const frozen = k => effGoal(p, k) === 0 && cnt(k) === 0;
  let k = full(cur) ? cur : prevWeek(cur), streak = 0, guard = 0;
  while (guard++ < 600) { if (full(k)) streak++; else if (!frozen(k)) break; k = prevWeek(k); }
  // Andere: Pausen sind oft privat. Dann gilt die Zahl, die ihr Handy selbst berechnet und im Profil gespeichert hat.
  if (p !== cfg.me) { const pr = PROFILES[p] || {}; if (+pr.flame > streak && pr.flame_week && String(pr.flame_week).slice(0, 10) >= dateKey(prevWeek(cur))) streak = +pr.flame; }
  return { counts, streak, week: perWeek.get(cur) || [], goal: effGoal(p, cur), base: weekGoal(p, cur), pauseDays: pauseDaysInWeek(p, cur) };
}
/* ---------- Pause (krank, verletzt, Urlaub, Sonstiges) ----------
   Eine Pause ist ein privates Ereignis „pause“ (pid, from, to, Grund). Wer „Pause mit Buddys teilen“ eingeschaltet hat,
   schreibt dazu eine öffentliche Kopie ohne Grund. Spätere Ereignisse mit derselben pid ersetzen frühere. */
const PZ_REASON = {
  krank: { label: 'Krank', health: true, icon: 'thermo', title: 'Gute Besserung' },
  verletzt: { label: 'Verletzt', health: true, icon: 'plaster', title: 'Werd schnell wieder fit' },
  urlaub: { label: 'Urlaub', icon: 'umbrella', title: 'Schönen Urlaub' },
  sonst: { label: 'Sonstiges', icon: 'moon', title: 'Gönn dir die Pause' }
};
const dayNum = s => Math.round(new Date(s + 'T12:00').getTime() / 864e5);
const addDays = (s, n) => dateKey(new Date(new Date(s + 'T12:00').getTime() + n * 864e5));
const pzDate = s => { const d = new Date(s + 'T12:00'); return `${d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '')}, ${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.`; };
function pausesOf(p) { const m = st().pauses[p]; return m ? Object.values(m).filter(Boolean).sort((a, b) => a.from.localeCompare(b.from)) : []; }
function pauseOn(p, ds) { return pausesOf(p).find(x => x.from <= ds && ds <= x.to) || null; }
function pauseDaysInWeek(p, wk) { if (!pausesOf(p).length) return 0; const mon = dateKey(wk); let n = 0; for (let i = 0; i < 7; i++) if (pauseOn(p, addDays(mon, i))) n++; return n; }
function effGoal(p, wk) { const g = weekGoal(p, wk), pd = pauseDaysInWeek(p, wk); return pd ? Math.floor(g * (7 - pd) / 7) : g; }
const sharePause = () => !!(PROFILES[cfg.me] || {}).share_pause;
// Grund nur zeigen, wenn erlaubt: Gesundheitsgründe brauchen die Einwilligung
// 3.9.1: Pausengrund entfernt (Datenschutz). Alte Gründe werden nicht mehr angezeigt.
const pzReason = () => null;
function savePause(z) {
  const pid = z.pid || 'pz-' + uid().slice(0, 12);
  const base = { pid, from: z.from, to: z.to, ...(z.deleted ? { deleted: true } : {}) };
  const r = PZ_REASON[z.reason] && (!PZ_REASON[z.reason].health || hasConsent('health')) ? z.reason : '';
  addEvent('pause', { ...base, ...(r ? { reason: r } : {}) }, z.deleted ? 'Pause gelöscht' : `Pause ${pzDate(z.from)} bis ${pzDate(z.to)}${r ? ' · ' + PZ_REASON[r].label : ''}`, { private: true });
  if (sharePause()) addEvent('pause', { ...base, mirror: true }, z.deleted ? 'Pause gelöscht' : `Pause bis ${pzDate(z.to)}`);
  return pid;
}
// Teilen ein/aus: öffentliche Kopien aller eigenen Pausen anlegen bzw. zurückziehen
function pauseMirrors(on) { pausesOf(cfg.me).forEach(x => addEvent('pause', { pid: x.pid, from: x.from, to: x.to, mirror: true, ...(on ? {} : { deleted: true }) }, on ? `Pause bis ${pzDate(x.to)}` : 'Pause nicht mehr geteilt')); }
// Training an einem Pausentag beendet die Pause ab heute
function endPauseToday() {
  const t = todayStr(), ap = pauseOn(cfg.me, t); if (!ap) return;
  const y = addDays(t, -1);
  savePause(ap.from <= y ? { ...ap, to: y } : { ...ap, deleted: true });
}
// Eigene Flammenzahl im Profil speichern, damit Buddys sie auch ohne sichtbare Pausen richtig sehen
let flamePushing = false;
function pushFlame() {
  const pr = PROFILES[cfg.me]; if (!sb || !pr || flamePushing) return;
  const n = flameStats(cfg.me).streak, wk = dateKey(weekOf(Date.now()));
  if (+pr.flame === n && String(pr.flame_week || '').slice(0, 10) === wk) return;
  flamePushing = true;
  sb.from('profiles').update({ flame: n, flame_week: wk }).eq('id', cfg.me).then(r => { flamePushing = false; if (!r.error) { pr.flame = n; pr.flame_week = wk; } }, () => { flamePushing = false; });
}
const flameImg = (p, size) => pauseOn(p, todayStr()) ? `<span class="pz-fl" aria-hidden="true"${size ? ` style="width:${size}px;height:${size}px"` : ''}>${ICON.hourglass}</span>` : `<img src="${FLAME.W}" alt=""${size ? ` width="${size}" height="${size}"` : ''}>`;
/* Flammen-Liste: je Person Wochenflamme mit Streak, Antippen klappt die Tagesflammen auf */
const FLAME_OPEN = new Set();
function flameList() {
  const ppl = PEOPLE.map(p => ({ p, x: flameStats(p) })).sort((a, b) => b.x.streak - a.x.streak || (a.p === cfg.me ? -1 : 1));
  const rows = ppl.map(({ p, x }) => {
    const open = FLAME_OPEN.has(p), n = x.week.length, g = x.goal, ap = pauseOn(p, todayStr());
    const wk = ap ? `Pause bis ${pzDate(ap.to)}` : g === 0 ? 'Pause · Woche eingefroren' : n >= g ? `${n}/${g} · Wochenflamme sicher` : `${n}/${g} diese Woche`;
    return `<div class="fl-row"><button class="fl-head" data-act="fl-toggle" data-p="${esc(p)}" aria-expanded="${open}">${avatar(p, 36)}<span class="fl-who"><b>${p === cfg.me ? 'Du' : nm(p)}</b><span class="small muted">${wk}</span></span><span class="fl-n" aria-label="${x.streak} ${x.streak === 1 ? 'Woche' : 'Wochen'} Streak">${flameImg(p)}<b>${x.streak}</b></span></button>
      ${open ? `<div class="fl-days">${DAYS.filter(d => x.counts[d] || pdays(p).includes(d)).map(d => `<span class="fl-day"><img src="${FLAME[d]}" alt=""><span class="fl-k" style="color:${TONE_HEX[DAY_TONE[d]]}">${esc(dl(d, p))}</span><b class="mono">${x.counts[d]}</b></span>`).join('')}</div>` : ''}</div>`;
  }).join('');
  return `<div class="sec-title" id="flammen"><h2>Flammen</h2></div><section class="card fl-list">${rows}</section>`;
}
function viewDone(id) {
  const s = st(), w = s.workouts.find(x => x.id === id);
  if (!w) return null;
  const p = w.person, d = w.data.day, wk = weekOf(w.ts);
  const week = s.workouts.filter(x => x.person === p && weekOf(x.ts) === wk).sort((a, b) => new Date(a.ts) - new Date(b.ts));
  const g0 = weekGoal(p, wk), g = Math.max(1, effGoal(p, wk)), n = week.findIndex(x => x.id === id) + 1, full = n === g, pzCut = g < g0;
  const wort = k => ['', 'einem', 'zwei', 'drei', 'vier', 'fünf', 'sechs'][k] || k, rest = g - n;
  const streak = flameStats(p).streak;
  const wd = new Date(w.ts).toLocaleDateString('de-DE', { weekday: 'long' });
  const head = full
    ? `<h1 class="display done-t">Woche<br>geschafft</h1>
       <div class="mono done-s"><b>Wochenstreak ${streak}</b></div>
       <div class="mono muted small done-l">${streak > 1 ? `${streak} Wochen in Folge Wochenziel geschafft` : 'Deine erste Woche mit erreichtem Wochenziel'}${pzCut ? ' · Ziel wegen Pause angepasst' : ''}</div>`
    : `<h1 class="display done-k t-${DAY_TONE[d]}">${esc(wlabel(w))}</h1>
       <div class="done-s">${esc(w.data.title)}</div>
       <div class="mono muted small done-l">${n < g ? `${n} von ${g} diese Woche · noch ${rest === 1 ? 'eins' : wort(rest)} bis zur Wochenflamme` : `${n}. Training diese Woche · Wochenflamme schon sicher`}${pzCut ? ' · Ziel wegen Pause angepasst' : ''}</div>`;
  const skN = wSkipped(w), abTxt = w.abort ? `<div class="mono small done-ab">Abgebrochen · ${w.abort.done} von ${w.abort.plan} Sätzen</div>` : skN ? `<div class="mono small muted">Abgeschlossen · ${skN} ${skN === 1 ? 'Satz' : 'Sätze'} ausgelassen</div>` : '';
  // Leiste: Trainings und Pausentage der Woche nach Datum, dann leere Plätze bis zum Ziel. Scrollt, sobald sie nicht mehr auf den Bildschirm passt.
  const mon = dateKey(wk), wdays = new Set(week.map(x => dateKey(x.ts)));
  const items = week.map(x => ({ k: dateKey(x.ts), x }));
  for (let i = 0; i < 7; i++) { const dk = addDays(mon, i); if (pauseOn(p, dk) && !wdays.has(dk)) items.push({ k: dk, pz: true }); }
  items.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : new Date(a.x.ts) - new Date(b.x.ts)));
  const slots = items.map(({ k, x, pz }) => pz
    ? `<div class="done-slot"><div class="pz-slot">${ICON.hourglass}</div><span class="eyebrow">Pause</span></div>`
    : `<div class="done-slot${x.id === id ? ' cur' : ''}"><div class="glass${x.id === id ? ' new' : ''}${x.data.deload ? ' dl' : ''}${x.abort ? ' ab' : ''} t-${DAY_TONE[x.data.day]}"><img src="${FLAME[x.data.day]}" alt="" data-glow="${TONE_HEX[DAY_TONE[x.data.day]]}"></div><span class="eyebrow" style="color:${TONE_HEX[DAY_TONE[x.data.day]]}">${esc(wlabel(x))}</span></div>`);
  for (let i = week.length; i < g; i++) slots.push('<div class="done-slot"><div class="empty-slot"></div><span class="eyebrow">·</span></div>');
  return `<div class="done">
    <div class="done-top"><span class="eyebrow">${esc(wd)} · KW ${isoWeek(w.ts)}</span><a class="iconbtn glass" href="#start" aria-label="Schließen">${ICON.x}</a></div>
    <img class="done-hero" src="${full ? FLAME_HERO.W : FLAME_HERO[d]}" alt="${full ? 'Wochenflamme' : 'Flamme für ' + esc(dl(d, p))}">
    ${head}${abTxt}
    <div class="done-bar">${slots.join('')}</div>
    <a class="btn primary done-go" href="#start">Weiter</a>
  </div>`;
}
// Neues Training in der Leiste sichtbar machen (nur waagerecht scrollen)
function doneBarScroll() { const b = $('.done-bar'), c = b && b.querySelector('.cur'); if (!c || b.scrollWidth <= b.clientWidth) return; b.scrollLeft = c.offsetLeft - (b.clientWidth - c.offsetWidth) / 2; }
function weekStart() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7); }

// Tageskürzel (z. B. B&T) und Tagesfarbe
const dl = (d, p, k) => { p = p || cfg.me; const pl = (k === 'mine' ? planOf(p, 'mine') : st().plans[p] || {})[d] || planOf(p, 'mine')[d]; return (pl && pl.short) || DAY_SHORT[d]; };
// Kürzel eines Trainings: ab 3.0 im Training gespeichert (Mein Plan anderer ist nicht sichtbar), sonst aus dem Plan
// 3.9.8: ausgelassene (gestrichene) Sätze eines Trainings, Grund bleibt privat
const wSkipped = w => (w.data.entries || []).concat(w.data.out || []).reduce((a, en) => a + (en.rm ? en.rm.length : 0), 0);
const wlabel = w => (w && w.data && w.data.short) || dl(w.data.day, w.person, w.data.plan);
const dayChip = (d, p, extra = '', k) => `<span class="day t-${DAY_TONE[d]} ${extra}">${esc(dl(d, p, k))}</span>`;
// Avatar: Profilbild oder Glas mit weißem Buchstaben
/* Profilbild-Ersatz und Chat-Namen: je Person ein fester, entsättigter Ton aus Cyan, Magenta oder Gelb.
   Heute aus dem Namen abgeleitet, ab 3.0 aus der Buddy-ID. Zwei Personen bekommen nie denselben Ton. */
// 3.9.3: sechs Personenfarben (Manu, 14.12.): Gelb, Cyan, Magenta und die Mischfarben Grün, Blau, Rot, entsättigt und aufgehellt.
// Gilt für Avatare, Chat und die Linien im Crew-Vergleich.
const AV_FILL = ['hsl(55,35%,30%)', 'hsl(195,40%,30%)', 'hsl(320,35%,32%)', 'hsl(140,30%,28%)', 'hsl(250,32%,36%)', 'hsl(12,38%,34%)'];
const AV_TEXT = ['hsl(55,62%,70%)', 'hsl(195,62%,68%)', 'hsl(320,55%,72%)', 'hsl(140,42%,64%)', 'hsl(250,60%,76%)', 'hsl(12,62%,70%)'];
let _avIdx = null, _avKey = '';
function avIdx(p) {
  // 3.9.9.5: neu verteilen, sobald sich die Personenliste ändert (vorher blieb die Verteilung vom ersten Aufruf stehen, spätere Personen bekamen alle Gelb)
  if (!_avIdx || _avKey !== PEOPLE.join()) {
    _avKey = PEOPLE.join();
    _avIdx = {}; const used = new Set();
    PEOPLE.forEach(q => { let h = 0; for (const ch of q) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0; let i = h % 6; while (used.has(i) && used.size < 6) i = (i + 1) % 6; used.add(i); _avIdx[q] = i; });
  }
  return _avIdx[p] ?? 0;
}
const nameColor = p => AV_TEXT[avIdx(p)];
function avatar(p, size = 32) {
  const img = st().avatars[p];
  const st_ = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px`;
  return img ? `<img class="av" src="${esc(img)}" alt="${nm(p)}" style="${st_}">` : `<span class="av" style="${st_};background:${AV_FILL[avIdx(p)]}" aria-hidden="true">${esc((pname(p)[0] || '?').toUpperCase())}</span>`;
}

const ICON = {
  gLh: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12h20"/><rect x="5" y="6" width="3" height="12" rx="1"/><rect x="16" y="6" width="3" height="12" rx="1"/></svg>',
  gSz: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12h2"/><path d="M20 12h2"/><rect x="4" y="7" width="2.5" height="10" rx="1.1"/><rect x="17.5" y="7" width="2.5" height="10" rx="1.1"/><path d="M6.5 12L8.5 10l2.5 4 1-1.5 1 1.5 2.5-4 2 2"/></svg>',
  gSmith: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3v18M20 3v18M2 11h20"/><rect x="6.5" y="7" width="2.5" height="8" rx="1"/><rect x="15" y="7" width="2.5" height="8" rx="1"/></svg>',
  gMa: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4v16"/><path d="M4 12h16"/><rect x="8" y="4" width="3.5" height="16" rx="1.5"/><rect x="13" y="7" width="3" height="10" rx="1.3"/></svg>',
  tune: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/></svg>',
  plate: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 4.6A7.6 7.6 0 1 1 12.5 19.4"/><circle cx="9.6" cy="12" r="7.4"/><circle cx="9.6" cy="12" r="2"/></svg>',
  pen12: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  qr: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/></svg>',
  more: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  book: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2z"/><path d="M4 20a2 2 0 0 0 2 2h13v-4"/><path d="M9 7h6"/></svg>',
  pen: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
  mail: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
  copy: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5v14l12-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
  ticket: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 6v12" stroke-dasharray="2 2.5"/></svg>',
  share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
  hourglass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12M6 21h12"/><path d="M7.5 3v1.5c0 3 4.5 4.5 4.5 7.5 0-3 4.5-4.5 4.5-7.5V3M7.5 21v-1.5c0-3 4.5-4.5 4.5-7.5 0 3 4.5 4.5 4.5 7.5V21"/></svg>',
  thermo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 14.6V5a2 2 0 0 0-4 0v9.6a4 4 0 1 0 4 0z"/><path d="M12 10v7"/></svg>',
  plaster: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g transform="rotate(-45 12 12)"><rect x="2" y="8" width="20" height="8" rx="4"/><path d="M9 8v8M15 8v8"/></g></svg>',
  umbrella: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 0 1 9 9H3a9 9 0 0 1 9-9z"/><path d="M12 12v6.5a2 2 0 0 0 4 0"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  left: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  right: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  x: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  stairs: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 20h6v-7h6V6h6"/></svg>',
  swap: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4 3 8l4 4"/><path d="M3 8h13"/><path d="m17 20 4-4-4-4"/><path d="M21 16H8"/></svg>',
  sync: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/></svg>',
  lock: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  cam: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  passkey: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="7.5" r="3.5"/><path d="M3 20v-1.5A4.5 4.5 0 0 1 7.5 14H11"/><circle cx="17" cy="13" r="2.5"/><path d="M17 15.5V21l1.5-1.2M17 18.5h1.5"/></svg>',
  key: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.8-9.8M17 6l3 3M14.5 8.5l2.5 2.5"/></svg>',
  eye: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  img: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
  flip: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/></svg>',
  barT: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="7" width="19" height="10" rx="1.5"/><path d="M8 12h8"/></svg>',
  dl: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>',
  expand: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
  warn: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17v.5"/></svg>',
  trendUp: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>',
  trophy: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  chat: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  send: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  emoplus: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.5A8.5 8.5 0 1 1 12.5 3.5"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/><path d="M19 2v6M16 5h6"/></svg>',
  bubble: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  trash: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13"/></svg>',
  del: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 5H9l-6 7 6 7h12z"/><path d="m16 9-5 6M11 9l5 6"/></svg>'
};

/* ---------- Lokaler Speicher ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('hb.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('hb.' + k, JSON.stringify(v)); } catch (e) { toast('Speichern auf dem Handy fehlgeschlagen. Ist der Speicher voll?'); } }
};
let cfg = LS.get('cfg', { me: null, url: '', key: '' });
let events = LS.get('events', []);
let pending = LS.get('pending', []);
let lastSeq = LS.get('lastSeq', 0);
let lastSync = LS.get('lastSync', null);
let scriptVersion = null;   // bis 2.2: Version des Google-Skripts, ab 3.0 ohne Bedeutung
let draft = LS.get('draft', null);   // laufendes Training (wird unten beim Start bereinigt)
let seenIds = new Set(events.map(e => e.id));
// 3.9.1: Pausengründe gibt es nicht mehr. Alte Angaben auch aus dem Speicher auf dem Handy entfernen (Datenschutz).
const PZ_STRIP = / · (Krank|Verletzt|Urlaub|Sonstiges)$/;
function stripPauseReasons(list) { let ch = false; for (const e of list) if (e && e.type === 'pause') { if (e.data && 'reason' in e.data) { delete e.data.reason; ch = true; } if (typeof e.summary === 'string' && PZ_STRIP.test(e.summary)) { e.summary = e.summary.replace(PZ_STRIP, ''); ch = true; } } return ch; }
if (stripPauseReasons(events) | stripPauseReasons(pending)) saveLog();

function saveLog() { LS.set('events', events); LS.set('pending', pending); LS.set('lastSeq', lastSeq); }
function saveDraft() { if (draft && draft.edit) { LS.set('edraft', draft); return; } LS.set('draft', draft); }
function addEvent(type, data, summary, opts = {}) {
  const e = { id: uid(), ts: opts.ts || new Date().toISOString(), person: cfg.me, type, data, summary, ...(opts.private ? { private: true } : {}) };
  pending.push(e); saveLog(); invalidate();
  sync({ quiet: true });
  return e;
}

/* ---------- Daten aus der Tabelle immer bereinigen ---------- */
const safeUrl = v => (/^https?:\/\//i.test(String(v || '').trim()) ? String(v).trim() : '');
const str = (v, n = 500) => String(v ?? '').slice(0, n);
function cleanEx(x) {
  x = x || {};
  const type = TYPE_LABEL[x.type] && x.type !== 'kt' ? x.type : 'kg';
  const min = int(x.min) || 1;
  const id = str(x.id, 64) || 'x-' + uid().slice(0, 8);
  const o = {
    id, name: str(x.name, 80) || 'Übung', type, sets: Math.min(10, int(x.sets) || 3), min, max: Math.max(min, int(x.max) || min),
    step: isTimed(type) || type === 'ca' ? 0 : Math.max(0, num(x.step)), cue: str(x.cue), video: safeUrl(x.video), image: safeUrl(x.image),
    warmup: type === 'kg' && (x.warmup === undefined ? WARMUP_DEFAULT.has(id) : !!x.warmup), personal: !!x.personal
  };
  o.muscles = cleanMuscles(x.muscles) || libMuscles(id, o.name);
  if (type === 'kg' && (GEAR_KEYS.includes(x.gear) || x.gear === 'ma')) o.gear = x.gear;
  if (x.tpl && typeof x.tpl === 'string') o.tpl = str(x.tpl, 64);
  if ((type === 'kg' || type === 'bw') && GRIPS[x.grip]) o.grip = x.grip;   // 3.12: Griff oder Aufsatz
  if ((type === 'kg' || type === 'bw') && GRIPS[x.mg]) o.mg = x.mg;   // 3.12: mein Griff, wenn ich vom Crew-Plan abweiche
  if (x.ss && typeof x.ss === 'string') o.ss = str(x.ss, 24);   // 3.12: Supersatz, zwei Übungen mit derselben Kennung
  if (x.replaces) o.replaces = str(x.replaces, 64);
  if (x.kt && type === 'kg') o.kt = 1;   // 3.11: nur im laufenden Training
  return o;
}
function cleanPlan(p, day) {
  return { title: str(p && p.title, 40) || (DEFAULT_PLAN[day] ? DEFAULT_PLAN[day].title : 'Tag ' + (DAYS.indexOf(day) + 1)), short: str(p && p.short, 6).trim() || DAY_SHORT[day],
    exercises: (Array.isArray(p && p.exercises) ? p.exercises : []).slice(0, 25).map(cleanEx) };
}
function cleanEntry(en) {
  en = en || {};
  const type = TYPE_LABEL[en.type] ? en.type : 'kg';
  const o = {
    exId: str(en.exId, 64), name: str(en.name, 80), type, note: str(en.note, 1000), feel: FEEL[en.feel] ? en.feel : '',
    sets: (Array.isArray(en.sets) ? en.sets : []).slice(0, 20).map(s => {
      const o2 = type === 'time' ? { r: int(s && s.r) } : type === 'tr' ? { t: int(s && s.t), r: int(s && s.r) } : type === 'ca' ? { r: int(s && s.r), v: num(s && s.v), u: num(s && s.u) } : { w: num(s && (s.w0 !== undefined ? s.w0 : s.w)), r: int(s && s.r) };
      if ((type === 'kg' || type === 'kt') && s && s.b !== undefined && num(s.b) >= 0) o2.b = num(s.b);
      if (s && SET_FEEL[s.f]) o2.f = s.f;
      if (s && ADD_WHY[s.a]) o2.a = s.a;
      return o2;
    })
  };
  if (Array.isArray(en.rm) && en.rm.length) o.rm = en.rm.slice(0, 10).map(r => (REM_WHY[r] ? r : ''));
  if ((isTimed(type) || type === 'kt') && int(en.tt)) o.tt = int(en.tt);
  if ((type === 'kg' || type === 'kt') && (GEAR_KEYS.includes(en.g) || en.g === 'ma')) o.g = en.g;
  if ((type === 'kg' || type === 'kt') && en.e) o.e = 1;
  if (['kg', 'kt', 'bw'].includes(type) && GRIPS[en.gr]) o.gr = en.gr;
  if (en.ss && typeof en.ss === 'object' && en.ss.w) o.ss = { w: str(en.ss.w, 64), k: en.ss.k === 'b' ? 'b' : 'a', ...(int(en.ss.x) ? { x: Math.min(120, int(en.ss.x)) } : {}) };
  if (en.from && typeof en.from === 'object' && en.from.id) o.from = { id: str(en.from.id, 64), name: str(en.from.name, 80) };
  return o;
}
// Bewertung eines Satzes; alte Einträge hatten nur eine Bewertung pro Übung
// 3.9.6: vier Stufen „noch im Tank“ (4+ / 2–3 / 1 / Limit). Für die Steigerung zählen 2–3 wie früher „Locker“,
// 1 wie „Passt“, Limit wie „Am Limit“; 4+ ist eine Stufe darüber.
const FEEL_KEY = { a4: 'a4', a2: 'locker', a1: 'passt', lim: 'limit', locker: 'locker', passt: 'passt', limit: 'limit' };
const FEEL_ORDER = ['limit', 'passt', 'locker', 'a4'];
const easyFeel = f => f === 'locker' || f === 'a4';
function setFeel(h, j) {
  const s = h.sets[j];
  if (s && s.f) return FEEL_KEY[s.f] || '';
  if (h.feel === 'leicht') return 'locker';
  if (h.feel === 'schwer' && j === h.sets.length - 1) return 'limit';
  return '';
}
const AVATAR_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

/* ---------- Zustand aus dem Log berechnen ---------- */
let _st = null;
function invalidate() { _st = null; }
function st() { return _st || (_st = buildState()); }

function buildState() {
  const all = events.slice().sort((a, b) => a.seq - b.seq)
    .concat(pending.filter(p => !seenIds.has(p.id)).sort((a, b) => a.ts.localeCompare(b.ts)));
  const s = { aim: {}, exmode: {}, gpref: {}, gfix: {}, grfix: {}, spotSeen: {}, spotMyReact: {}, spotReacts: {}, pauses: {}, plans: {}, mine: {}, last: {}, lastBy: {}, workouts: [], extras: [], lastCa: {}, skips: [], swaps: [], feed: [], changes: {}, lastChange: {}, lastShared: {}, decisions: {}, lastAction: {}, hist: {}, wedits: [], exInfo: {}, bw: {}, avatars: {}, first: {}, gym: {}, plates: {}, empty: {}, lib: null, libWarn: [], libHist: {} };
  _st = s; // für dl() während des Aufbaus
  // Nachträgliche Änderungen an abgeschlossenen Trainings: es gilt die jeweils letzte, nur von derselben Person
  const edits = {}, libEv = [], planHints = {};
  all.forEach(e => { if (e.type === 'workout_edit' && e.data && typeof e.data.ref === 'string') edits[e.data.ref] = e; });
  // „undefined“: Platzhalter, solange es noch keinen Buddy gibt (partner() liefert dann nichts)
  [...PEOPLE, 'undefined'].forEach(p => { s.plans[p] = clone(DEFAULT_PLAN); s.hist[p] = {}; s.last[p] = null; s.bw[p] = []; });
  PD(DEFAULT_PLAN).forEach(d => DEFAULT_PLAN[d].exercises.forEach(x => { s.exInfo[x.id] = { name: x.name, type: x.type }; }));
  all.forEach((e, k) => {
    if (!PEOPLE.includes(e.person) || !e.id || !e.ts) return;
    const ed = e.type === 'workout' ? edits[e.id] : null;
    if (ed && (ed.person === e.person || (ed.data && ed.data.as === e.person))) {
      if (ed.data.deleted) return;
      e = { ...e, data: { ...(e.data || {}), entries: ed.data.entries, edited: ed.ts, editedBy: ed.person } };
    }
    const d = e.data || {}; e.k = k;
    if (!s.first[e.person]) s.first[e.person] = e.ts;
    if (e.type === 'workout') {
      if (!DAYS.includes(d.day)) return;
      d.title = str(d.title, 40); d.entries = (Array.isArray(d.entries) ? d.entries : []).map(cleanEntry);
      d.deload = !!d.deload; d.deloadSkipped = !!d.deloadSkipped;
      d.out = (Array.isArray(d.out) ? d.out : []).slice(0, 25).map(o => ({ exId: str(o && o.exId, 60), name: str(o && o.name, 60), rm: (Array.isArray(o && o.rm) ? o.rm : []).slice(0, 10).map(r => (REM_WHY[r] ? r : '')) })).filter(o => o.exId && o.rm.length);   // 3.9.8: komplett ausgelassene Übungen
      if (isNaN(new Date(d.start))) d.start = e.ts;
      if (isNaN(new Date(d.end))) d.end = e.ts;
      // 3.9.6/3.9.7 speicherten versehentlich die Satzzahl unter „plan“ (überschrieb mine/crew). Ab 3.9.8: Satzzahl in „pn“.
      const rawPlan = d.plan, oldN = typeof rawPlan === 'number' ? rawPlan : 0;
      if (oldN) {   // Plan-Art aus den Übungen zurückgewinnen: welcher Plan dieses Tages passt besser?
        const ids = new Set(d.entries.map(en => en.exId)), hit = P => { const x = P && P[d.day]; return x ? x.exercises.filter(y => ids.has(y.id)).length : -1; };
        d.plan = s.mine[e.person] && hit(s.mine[e.person]) > hit(s.plans[e.person]) ? 'mine' : 'crew';
      } else d.plan = rawPlan === 'mine' ? 'mine' : 'crew';
      { // Abgebrochen: weniger Sätze als geplant. Neue Trainings speichern die geplante Zahl (mit − Satz), alte rechnen mit dem Plan dieses Tages minus gestrichene Sätze.
        const pl = (d.plan === 'mine' && s.mine[e.person] ? s.mine[e.person] : s.plans[e.person])[d.day];
        const rmN = d.entries.concat(d.out).reduce((a, en) => a + (en.rm ? en.rm.length : 0), 0);
        const planned = int(d.pn) || oldN || (pl ? Math.max(0, pl.exercises.reduce((a, x) => a + (d.deload ? Math.ceil((+x.sets || 1) / 2) : (+x.sets || 0)), 0) - rmN) : 0);
        const doneN = d.entries.reduce((a, en) => a + en.sets.filter(st_ => int(st_.r) > 0).length, 0);
        e.abort = planned > 0 && doneN < planned ? { done: doneN, plan: planned } : null;
      }
      // 3.11.2: Cardio nach dem Krafttraining am selben Tag. Liegt getrennt, damit ein Tag nur einmal zählt (Flamme, Wochenziel, Rotation, Deload).
      d.extra = !!d.extra && d.entries.length > 0 && d.entries.every(en => en.type === 'ca');
      if (d.extra) { e.abort = null; s.extras.push(e); s.lastCa[e.person] = e.ts; }
      else { s.workouts.push(e); s.last[e.person] = s.lastBy[e.person + '|' + d.plan] = { day: d.day, plan: d.plan, ts: e.ts, kind: 'workout' }; }
      d.entries.forEach(en => {
        (s.hist[e.person][en.exId] = s.hist[e.person][en.exId] || []).push({ ts: e.ts, wid: e.id, sets: en.sets, rm: en.rm || [], tt: en.tt || 0, note: en.note, feel: en.feel, type: en.type, name: en.name, day: d.day, person: e.person, aim: AIM_KEYS.includes(d.aim) ? d.aim : 'muskel', deload: d.deload, load: en.load, g: en.g, e: en.e, gr: en.gr, ss: en.ss, ed: d.edited || '' });
        s.exInfo[en.exId] = { name: en.name, type: en.type };
      });
      s.feed.push(e);
    } else if (e.type === 'workout_edit') {
      // Training des anderen angepasst (Entwickleroptionen): erscheint in den Neuigkeiten und beim anderen in der Glocke
      if (typeof d.ref === 'string' && !d.deleted && PEOPLE.includes(d.as) && d.as !== e.person) {
        d.chg = (Array.isArray(d.chg) ? d.chg : []).slice(0, 12).map(c => str(c, 120)).filter(Boolean);
        s.wedits.push(e); s.feed.push(e);
      }
    } else if (e.type === 'skip') {
      if (!DAYS.includes(d.day)) return;
      d.plan = d.plan === 'mine' ? 'mine' : 'crew';
      s.last[e.person] = s.lastBy[e.person + '|' + d.plan] = { day: d.day, plan: d.plan, ts: e.ts, kind: 'skip' }; s.skips.push(e);
    } else if (e.type === 'pause') {
      const re = /^\d{4}-\d\d-\d\d$/;
      if (typeof d.pid !== 'string' || !re.test(d.from || '') || !re.test(d.to || '')) return;
      if (e.person === cfg.me && d.mirror) return;   // eigene öffentliche Kopie: das private Original gilt
      const m = s.pauses[e.person] = s.pauses[e.person] || {};
      m[d.pid] = d.deleted ? null : { pid: d.pid, from: d.from <= d.to ? d.from : d.to, to: d.to >= d.from ? d.to : d.from, reason: PZ_REASON[d.reason] ? d.reason : '', ts: e.ts };
    } else if (e.type === 'plan_change') {
      if (!DAYS.includes(d.day)) return;
      // Pläne vor 2.0 trugen Muskeln, Ausführung und Video selbst: einmalig als Stand für die Bibliothek übernehmen
      if (!d.v2) (Array.isArray(d.exercises) ? d.exercises : []).forEach(rx => {
        if (!rx || typeof rx.id !== 'string' || !rx.id) return;
        const seed = LIB_SEED[rx.id], h = planHints[rx.id] = planHints[rx.id] || { id: rx.id };
        h.name = str(rx.name, 80).trim() || h.name; if (TYPE_LABEL[rx.type]) h.type = rx.type; h.ts = e.ts; h.by = e.person;
        const m = cleanMuscles(rx.muscles);
        if (m && (m.p.length || m.s.length) && (!seed || JSON.stringify(m) !== JSON.stringify({ p: seed.p, s: seed.s }))) { h.p = m.p; h.s = m.s; }
        if (rx.cue && (!seed || rx.cue !== seed.cue)) h.cue = str(rx.cue, 1500);
        if (safeUrl(rx.video)) h.video = safeUrl(rx.video);
        if (int(rx.sets) && int(rx.min) && !seed) { h.sets = int(rx.sets); h.min = int(rx.min); h.max = int(rx.max); }
      });
      if (d.plan === 'mine') {
        // Mein Plan startet als Kopie des Crew-Plans zum Zeitpunkt der ersten eigenen Änderung
        const mp = s.mine[e.person] = s.mine[e.person] || clone(s.plans[e.person]);
        if (d.deleted) { if (PD(mp).length > 1) delete mp[d.day]; }
        else { const p = cleanPlan(d, d.day); mp[d.day] = p; p.exercises.forEach(x => { s.exInfo[x.id] = s.exInfo[x.id] || { name: x.name, type: x.type }; }); }
        return;
      }
      if (d.deleted) {
        if (!s.plans[e.person][d.day] || PD(s.plans[e.person]).length < 2) return;
        delete s.plans[e.person][d.day];
        s.changes[e.id] = e; s.lastShared[e.person + '|' + d.day] = e; s.lastChange[e.person + '|' + d.day] = e; s.lastAction[e.person + '|' + d.day] = k;
        return;
      }
      const p = cleanPlan(d, d.day); d.title = p.title; d.short = p.short; d.exercises = p.exercises;
      if (sharedDiff(s.plans[e.person][d.day] || EMPTY_DAY, p).length) s.lastShared[e.person + '|' + d.day] = e;
      s.plans[e.person][d.day] = clone(p);
      p.exercises.forEach(x => { s.exInfo[x.id] = s.exInfo[x.id] || { name: x.name, type: x.type }; s.exInfo[x.id].name = x.name; });
      s.changes[e.id] = e; s.lastChange[e.person + '|' + d.day] = e; s.lastAction[e.person + '|' + d.day] = k;
    } else if (e.type === 'plan_decision') {
      const ch = s.changes[d.changeId];
      const decision = d.decision === 'accepted' ? 'accepted' : 'dismissed';
      s.decisions[e.person + '|' + d.changeId] = { decision, k, ts: e.ts };
      if (ch && decision === 'accepted') {
        if ((d.result && d.result.deleted) || (!d.result && ch.data.deleted)) { if (PD(s.plans[e.person]).length > 1) delete s.plans[e.person][ch.data.day]; }
        else s.plans[e.person][ch.data.day] = d.result && Array.isArray(d.result.exercises) ? cleanPlan(d.result, ch.data.day) : cleanPlan(ch.data, ch.data.day);
        s.lastAction[e.person + '|' + ch.data.day] = k;
      }
    } else if (e.type === 'swap') {
      if (!DAYS.includes(d.day) || !d.to) return;
      d.to = cleanEx(d.to); d.fromId = str(d.fromId, 64); d.fromName = str(d.fromName, 80); d.date = str(d.date, 10);
      s.exInfo[d.to.id] = s.exInfo[d.to.id] || { name: d.to.name, type: d.to.type };
      s.swaps.push(e); s.feed.push(e);
    } else if (e.type === 'bodyweight') {
      const kg = num(d.kg);
      if (kg >= 30 && kg <= 300) {
        const from = /^\d{4}-\d{2}-\d{2}$/.test(d.from || '') ? d.from : dateKey(e.ts);
        const list = s.bw[e.person], i = list.findIndex(b => b.from === from);
        if (i >= 0) list.splice(i, 1);   // gleicher Tag: der neuere Eintrag gilt
        list.push({ ts: e.ts, kg, from });
        list.sort((a, b) => a.from.localeCompare(b.from));
      }
    } else if (e.type === 'lib') {
      if (typeof d.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(d.id)) { libEv.push(e); (s.libHist[d.id] = s.libHist[d.id] || []).push(e); }
    } else if (e.type === 'spot_seen') {
      if (typeof d.spot === 'string') (s.spotSeen[d.spot] = s.spotSeen[d.spot] || new Set()).add(e.person);
    } else if (e.type === 'spot_react') {
      // eine Reaktion pro Person und Spot, die letzte zählt; leeres Emoji nimmt sie zurück
      if (typeof d.spot === 'string' && (d.emoji === '' || isEmoji(d.emoji))) {
        const r = s.spotReacts[d.spot] = s.spotReacts[d.spot] || {}, prev = r[e.person];
        if (prev && prev.ev) { const k = s.feed.indexOf(prev.ev); if (k >= 0) s.feed.splice(k, 1); }
        if (d.emoji) r[e.person] = { emoji: d.emoji, ts: e.ts, ev: d.owner === cfg.me && e.person !== cfg.me ? e : null }; else delete r[e.person];
        if (e.person === cfg.me) { if (d.emoji) s.spotMyReact[d.spot] = d.emoji; else delete s.spotMyReact[d.spot]; }
        if (d.emoji && d.owner === cfg.me && e.person !== cfg.me) s.feed.push(e);
      }
    } else if (e.type === 'gym') {
      const g = s.gym[e.person] = s.gym[e.person] || { bars: {}, uex: {} };
      if (d.bars && typeof d.bars === 'object') Object.keys(BAR_DEFAULT).forEach(k => { if (d.bars[k] == null) return; const v = num(d.bars[k]); if (v >= 0 && v <= 100) g.bars[k] = v; });
      if (d.unit === 'kg' || d.unit === 'lb') g.unit = d.unit;
      if (d.uex && typeof d.uex === 'object') Object.entries(d.uex).slice(0, 200).forEach(([k, v]) => { if (!/^[A-Za-z0-9_-]{1,64}$/.test(k)) return; if (v === 'kg' || v === 'lb') g.uex[k] = v; else delete g.uex[k]; });
    } else if (e.type === 'plates') {
      const ok = a => (Array.isArray(a) ? [...new Set(a.map(num).filter(v => v > 0 && v <= 60))].sort((x, y) => y - x).slice(0, 12) : null);
      s.plates[e.person] = { kg: ok(d.kg), lb: ok(d.lb), share: !!d.share, ts: e.ts };
    } else if (e.type === 'aim') {
      // 3.10: Ziel und Erfahrung. Erfahrung wird nur beim Start gesetzt, ein späteres Ereignis ohne exp behält sie.
      if (AIM_KEYS.includes(d.aim)) { const o = s.aim[e.person] || {}, had = s.workouts.some(w => w.person === e.person);
        // 3.11.1: zurück zum vorigen Ziel, ohne dazwischen trainiert zu haben → alles wie vorher, die Analyse läuft weiter
        if (o.old && o.old.aim === d.aim && !s.workouts.some(w => w.person === e.person && new Date(w.ts) > new Date(o.since))) { s.aim[e.person] = { ...o, ...o.old, old: null }; }
        else s.aim[e.person] = { old: (o.aim || (had ? 'muskel' : d.aim)) !== d.aim ? { aim: o.aim || 'muskel', since: o.since || '', prev: o.prev || '' } : o.old || null, aim: d.aim, exp: EXP_KEYS.includes(d.exp) ? d.exp : o.exp || '', back: d.exp ? !!d.back : !!o.back, since: (o.aim || (s.workouts.some(w => w.person === e.person) ? 'muskel' : d.aim)) !== d.aim ? e.ts : o.since || e.ts, start: o.start || e.ts, prev: o.aim ? (o.aim !== d.aim ? o.aim : o.prev || '') : s.workouts.some(w => w.person === e.person) && d.aim !== 'muskel' ? 'muskel' : '' }; }
    } else if (e.type === 'exmode') {
      // 3.11: Satzart je Übung beim Ziel Ausdauer: t = Gewicht × Zeit, r = Wiederholungen
      if (typeof d.exId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(d.exId) && ['t', 'r'].includes(d.m)) (s.exmode[e.person] = s.exmode[e.person] || {})[d.exId] = d.m;
    } else if (e.type === 'gear_pref' || e.type === 'gear_fix') {
      // 3.9.3: mein Gerät je Bewegung; „Korrigieren, Verlauf bleibt“ schreibt meine bisherigen Einträge auf das neue Gerät um
      const ok = g => GEAR_KEYS.includes(g);
      if (typeof d.exId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(d.exId) && ok(d.to || d.g)) {
        // 3.12: je Griff ein eigenes Gerät (Enges Bankdrücken an der Smith, normales an der Langhantel)
        const mv = LIB_MOVE[d.exId], gr = GRIPS[d.gr] ? d.gr : (mv && mv[2]) || '';
        (s.gpref[e.person] = s.gpref[e.person] || {})[(mv && mv[2] ? mv[0] : d.exId) + (gr ? '|' + gr : '')] = d.to || d.g;
        if (e.type === 'gear_fix' && ok(d.from)) (s.gfix[e.person] = s.gfix[e.person] || []).push({ exId: d.exId, from: d.from, to: d.to, ts: e.ts, gr: GRIPS[d.gr] ? d.gr : '' });
      }
    } else if (e.type === 'grip_fix') {
      // 3.12: „Griff korrigieren“: nur die gewählten Trainings (wids). Die Einträge selbst bleiben unverändert, das Ereignis ordnet sie beim Lesen zu
      if (typeof d.exId === 'string' && GRIPS[d.from] && GRIPS[d.to] && Array.isArray(d.wids)) (s.grfix[e.person] = s.grfix[e.person] || []).push({ exId: d.exId, from: d.from, to: d.to, wids: new Set(d.wids.slice(0, 2000)), ts: e.ts });
    } else if (e.type === 'empty_w') {
      if (typeof d.exId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(d.exId)) {
        const kg = d.kg == null || d.kg === '' ? null : num(d.kg);
        (s.empty[e.person] = s.empty[e.person] || {})[d.exId] = kg == null || !(kg >= 0 && kg <= 500) ? { kg: null, ts: e.ts } : { kg, from: typeof d.from === 'string' ? d.from.slice(0, 64) : '', ts: e.ts };
      }
    } else if (e.type === 'avatar') {
      if (d.img === '') delete s.avatars[e.person];
      else if (typeof d.img === 'string' && d.img.length < 60000 && AVATAR_RE.test(d.img)) s.avatars[e.person] = d.img;
    } else if (e.type === 'crew_avatar') {
      // 3.9.9.5: Crew-Bild, nur vom Crew-Chef
      if (CREW && d.crew === CREW.id && e.person === CREW.owner) {
        const k = 'crew:' + CREW.id;
        if (d.img === '') delete s.avatars[k];
        else if (typeof d.img === 'string' && d.img.length < 60000 && AVATAR_RE.test(d.img)) s.avatars[k] = d.img;
      }
    }
  });
  rebaseHist(s);
  s.feed.reverse();
  buildLib(s, libEv, planHints);
  return s;
}
// 3.9: Verlauf mit dem aktuellen Stangen- bzw. Leergewicht der Person rechnen. Ohne b (vor 3.9): Stange war schon im
// Gesamtgewicht, an Maschinen mit Scheiben zählten nur die Scheiben. Fehlt mir selbst das Leergewicht, zählen bei allen nur die Scheiben.
function rebaseHist(s) {
  assignGear(s);
  Object.keys(s.hist).forEach(p => {
    if (!PEOPLE.includes(p)) return;
    Object.entries(s.hist[p]).forEach(([id, list]) => list.forEach(h => {
      if (h.type !== 'kg') return;
      const g = h.g || '';
      if (!plateGear(g)) return;
      // Smith vor 3.9.3: fester Schlitten (15 kg) bleibt, wie er eingetragen wurde
      if (g === 'smith' && !h.e) return;
      let cur;
      if (g === 'pm' || g === 'smith') { const e = emptyIn(s, g === 'smith' ? '_smith' : (LIB_MOVE[id] || [id])[0]) || emptyIn(s, id); cur = e && e.kg != null ? e.kg : 0; }
      else cur = (s.gym[p] && s.gym[p].bars[g] != null) ? s.gym[p].bars[g] : BAR_DEFAULT[g];
      h.sets.forEach(z => { if (z.w0 === undefined) z.w0 = z.w; const b = z.b !== undefined ? z.b : g === 'pm' ? 0 : cur; z.w = r2(z.w0 - b + cur); });
    }));
  });
}
// 3.9.3: Jeder Verlaufseintrag bekommt sein Gerät. Reihenfolge: am Eintrag gespeichert (ab 3.9.0 bei Stangen, ab 3.9.3 immer),
// zusammengelegte Übung (LIB_MOVE), Gerät im Plan, Standard der Bewegung. „ma“ wird je Bewegung zu Kabel oder Maschine.
// Einzelkorrektur (Manu, 15.12.2026): Konzentrationscurls am 09.12.2026 waren Scott-Curls mit Kurzhantel.
const HIST_FIX = [{ from: 'konzentrationscurls', date: '2026-12-09', to: 'scott-curls', g: 'kh' }];
// 3.9.4: auch eigene Kopien (z. B. „konzentrationscurls-ab12cd“)
const fixFrom = (f, id) => id === f.from || String(id || '').startsWith(f.from + '-');
const histFix = (id, ts) => HIST_FIX.find(f => fixFrom(f, id) && dateKey(ts) === f.date) || null;
function assignGear(s) {
  Object.keys(s.hist).forEach(p => {
    if (!PEOPLE.includes(p)) return;
    const gm = {}; [s.plans[p], s.mine[p]].forEach(pl => pl && Object.values(pl).forEach(d => d && (d.exercises || []).forEach(x => { if (x.gear && !gm[x.id]) gm[x.id] = x.gear; })));
    Object.entries(s.hist[p]).forEach(([id, list]) => {
      const keep = [];
      // 3.9.9.2: Einträge ohne gespeichertes Gerät nehmen das Gerät des ersten Eintrags, der eins gespeichert hat,
      // nicht das heutige Gerät im Plan. Sonst kippt ein späterer Gerätewechsel im Plan die ganze Vergangenheit.
      const first = (list.slice().sort((a, b) => a.ts.localeCompare(b.ts)).find(h => h.type === 'kg' && h.g) || {}).g || '';
      list.forEach(h => {
        const f = histFix(id, h.ts);
        if (f) { h.g = f.g; (s.hist[p][f.to] = s.hist[p][f.to] || []).push(h); return; }
        keep.push(h);
        if (h.type !== 'kg') return;
        const mv = LIB_MOVE[id];
        h.g = gearFix(mv ? mv[0] : id, h.g || (mv && mv[1]) || first || gm[id] || '') || GEAR_DEFAULT[id] || '';
        // 3.12: bei Übungen, die als Griff weiterleben, gilt eine alte Korrektur nur für ihre eigene Kennung, eine neue nur für ihren Griff
        const tid = mv ? mv[0] : id, X = { id: tid, type: 'kg' };
        (s.gfix[p] || []).forEach(f => { if ((f.gr ? f.exId === tid && gripCanon(X, h.gr || (mv && mv[2])) === gripCanon(X, f.gr) : f.exId === (mv && mv[2] ? id : tid)) && f.from === h.g && h.ts <= f.ts) h.g = f.to; });
      });
      s.hist[p][id] = keep;
      if (!keep.length) delete s.hist[p][id];
    });
    Object.values(s.hist[p]).forEach(l => l.sort((a, b) => a.ts.localeCompare(b.ts)));
  });
}
// Bibliothek zusammensetzen und auf Pläne, Verlauf und Trainings anwenden (Namen, Muskeln, Ausführung, Zusammenführen)
function buildLib(s, libEv, planHints) {
  const lib = {}, warn = [];
  Object.values(LIB_SEED).forEach(L => { lib[L.id] = { ...L, p: L.p.slice(), s: L.s.slice() }; });
  const recs = [];
  Object.entries(s.exInfo).forEach(([id, v]) => { if (!lib[id] && !planHints[id]) { const m = libMuscles(id, v.name); recs.push({ id, name: v.name, type: v.type, p: m.p, s: m.s, ts: '0' }); } });
  Object.values(planHints).forEach(h => recs.push({ ...h, ts: h.ts || '0' }));
  (Array.isArray(libSheet) ? libSheet : []).forEach(r => { const x = libFromRow(r, warn); if (x) recs.push(x); });
  libEv.forEach(e => recs.push({ ...e.data, ts: e.ts, by: e.person }));
  recs.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
  recs.forEach(r => {
    const base = lib[r.id];
    if (base && r.ts && base.ts && base.ts > r.ts) return;
    const L = cleanLib(r, base);
    if (!L.ts && base) L.ts = base.ts;
    if (r.into && !lib[r.into] && !recs.some(x => x.id === r.into)) { L.into = ''; }
    lib[r.id] = L;
  });
  // Name im Feld „Zusammengeführt in“ aus dem Blatt → Kennung
  Object.values(lib).forEach(L => { if (L.into && !lib[L.into]) { const t = Object.values(lib).find(y => normName(y.name) === normName(L.into)); L.into = t && t.id !== L.id ? t.id : ''; } if (L.into === L.id) L.into = ''; });
  // 3.9.3: zusammengelegte Übungen hängen immer an ihrer Bewegung, alte Seed-Namen werden zu Bewegungsnamen
  Object.entries(LIB_MOVE).forEach(([id, [to, , gr]]) => {
    if (!lib[id] || !lib[to]) return;
    // 3.12: das Ziel muss sichtbar bleiben, auch wenn jemand nur die andere Ausführung benutzt oder beide andersherum zusammengeführt hat
    if (gr) { if (lib[to].into === id) { lib[to].into = ''; lib[to].hidden = false; } if (!lib[id].hidden && !lib[id].del && !lib[id].into) { lib[to].hidden = false; lib[to].del = false; } }
    lib[id].into = to; lib[id].hidden = true;
  });
  [LIB_OLD_NAME, LIB_OLD_NAME2].forEach(o => Object.entries(o).forEach(([id, n]) => { const L = lib[id]; if (L && LIB_SEED[id] && L.name === n) L.name = LIB_SEED[id].name; }));
  s.lib = lib; s.libWarn = warn;
  const T = id => libTarget(lib, id);
  PEOPLE.forEach(p => Object.keys(s.hist[p]).forEach(id => {
    const t = T(id); if (t === id) return;
    const mg = moveGrip(lib, id); if (mg) s.hist[p][id].forEach(h => { h.gr = h.gr || mg; });
    s.hist[p][t] = (s.hist[p][t] || []).concat(s.hist[p][id]).sort((a, b) => a.ts.localeCompare(b.ts)); delete s.hist[p][id];
  }));
  // 3.12: jeder Verlaufseintrag bekommt seinen Griff: gespeichert, sonst aus der alten Übung (Enges Bankdrücken = eng), sonst der Standard.
  // Danach gelten die nachträglichen Korrekturen. Die Einträge im Log bleiben unverändert.
  const GRS = new Map();
  PEOPLE.forEach(p => Object.entries(s.hist[p]).forEach(([id, list]) => list.forEach(h => {
    const X = { id, type: h.type === 'kt' ? 'kg' : h.type, tpl: (lib[id] || {}).tpl, gear: h.g };
    if (!gripsOf(X).length) { h.gr = ''; return; }
    h.gr = gripFix(X, h.gr);
    (s.grfix[p] || []).forEach(f => { if (T(f.exId) === id && f.wids.has(h.wid) && !(h.ed && h.ed > f.ts) && gripCanon(X, f.from) === gripCanon(X, h.gr)) h.gr = gripFix(X, f.to); });
    GRS.set(h.sets, h.gr);
  })));
  PEOPLE.flatMap(p => [s.plans[p], s.mine[p]]).filter(Boolean).forEach(plan => PD(plan).forEach(d => {
    const pl = plan[d], seen = new Set();
    pl.exercises = pl.exercises.filter(x => {
      const mv = LIB_MOVE[x.id], mg = moveGrip(lib, x.id); if (mv && mv[1] && !x.gear && x.type === 'kg') x.gear = mv[1];
      x.id = T(x.id); if (x.gear) x.gear = gearFix(x.id, x.gear);
      const gc = gripCanon(x, x.grip || mg); if (gc) x.grip = gc; else delete x.grip;   // Standard = leer, damit Pläne gleich bleiben
      if (x.mg && gripCanon(x, x.mg) === gc) delete x.mg;
      const key = x.id + '|' + (x.type === 'kg' ? gearOf(x) : '') + '|' + gc; if (seen.has(key)) return false; seen.add(key);
      const L = lib[x.id];
      if (L && !L.del) { x.name = L.name; x.type = L.type; x.muscles = gripMus(L.id, gripOf(x)) || { p: L.p.slice(), s: L.s.slice() }; x.cue = L.cue; x.video = L.video; if (isTimed(x.type)) x.step = 0; if (x.type !== 'kg') x.warmup = false; }
      return true;
    });
    // 3.12: Supersatz nur im eigenen Plan und nur als Paar direkt untereinander
    const ex = pl.exercises, mineP = PEOPLE.some(p => s.mine[p] === plan);
    ex.forEach((x, i) => { if (!x.ss) return; const n = ex.filter(y => y.ss === x.ss).length, nb = (ex[i + 1] || {}).ss === x.ss || (ex[i - 1] || {}).ss === x.ss; if (!mineP || n !== 2 || !nb) x.ss_ = 1; });
    ex.forEach(x => { if (x.ss_) { delete x.ss_; delete x.ss; } });
  }));
  // Trainings nur als Kopie anpassen: die Einträge im Log bleiben unverändert (Zusammenführen lässt sich trennen)
  const swapW = new Map();
  const fixW = w => {
    const ents = w.data.entries.map(en => { const f = histFix(en.exId, w.ts), t = f ? f.to : T(en.exId), L = lib[t], mv = LIB_MOVE[en.exId], gr = GRS.get(en.sets) || ''; return t !== en.exId || (L && L.name !== en.name) || gr !== (en.gr || '') ? { ...en, exId: t, name: L ? L.name : en.name, ...(gr ? { gr } : {}), ...(f ? { g: f.g } : mv && mv[1] && !en.g && en.type === 'kg' ? { g: mv[1] } : {}) } : en; });
    if (ents.every((en, i) => en === w.data.entries[i])) return w;
    const nw = { ...w, data: { ...w.data, entries: ents } }; swapW.set(w, nw); return nw;
  };
  s.workouts = s.workouts.map(fixW); s.extras = s.extras.map(fixW);
  if (swapW.size) s.feed = s.feed.map(e => swapW.get(e) || e);
  PEOPLE.forEach(p => Object.entries(s.hist[p]).forEach(([id, list]) => { const L = lib[id]; if (L) list.forEach(h => { h.name = L.name; }); }));
  Object.keys(s.exInfo).forEach(id => { const L = lib[T(id)]; if (L) s.exInfo[id] = { name: L.name, type: L.type }; });
  Object.values(lib).forEach(L => { if (!s.exInfo[L.id]) s.exInfo[L.id] = { name: L.name, type: L.type }; });
}

// Plan eines Menschen: Crew-Plan oder Mein Plan (ohne eigene Änderung = der Crew-Plan)
const planOf = (p, k = 'crew') => (k === 'mine' ? st().mine[p] || st().plans[p] : st().plans[p]) || {};
const pdays = (p, k = 'crew') => PD(planOf(p, k));
const hasCrew = () => !!(CREW && CREW.id);
// aktueller Plan: der, aus dem zuletzt trainiert wurde; ohne Crew immer Mein Plan
function curPlan(p = cfg.me) { if (p === cfg.me && !hasCrew()) return 'mine'; const l = st().last[p]; return l && l.plan === 'mine' ? 'mine' : 'crew'; }
function nextDay(p, k = curPlan(p)) {
  const days = pdays(p, k), l = (k === 'mine' && p === cfg.me && !hasCrew() ? null : st().lastBy[p + '|' + k]) || st().last[p];
  if (!days.length) return 'A';
  // 3.11.1: in diesem Plan noch nicht trainiert (z. B. nach dem Crew-Austritt): die Rotation läuft ab dem letzten Training weiter
  if (!l) return days[0];
  const after = x => days.find(d => DAYS.indexOf(d) > DAYS.indexOf(x)) || days[0], nx = after(l.day);
  // 3.11.2: Cardio-Tag wäre dran, aber Cardio gab es schon nach dem letzten Krafttraining → er gilt als erledigt
  return st().lastCa[p] > l.ts && caDay(planOf(p, k)[nx]) ? after(nx) : nx;
}
// 3.11.2: reiner Cardio-Tag, Training nur mit Cardio, Training nach Kennung (auch Cardio nach dem Krafttraining)
const caDay = pl => !!pl && (pl.exercises || []).length > 0 && pl.exercises.every(x => x.type === 'ca');
const caOnly = w => w.data.entries.length > 0 && w.data.entries.every(en => en.type === 'ca');
const wById = id => st().workouts.find(w => w.id === id) || st().extras.find(w => w.id === id);
const dlDraft = () => draft.short || dl(draft.day, draft.person || null, draft.plan);
function isPending(id) { return !seenIds.has(id) && pending.some(p => p.id === id); }
// Körpergewicht nach Zeitraum: jeder Eintrag gilt ab seinem Datum bis zum nächsten, davor gilt der erste
function bwAt(p, when) {
  const list = st().bw[p] || [];
  if (!list.length) return null;
  const k = dateKey(when);
  let cur = list[0];
  for (const b of list) { if (b.from <= k) cur = b; else break; }
  return cur.kg;
}

/* ---------- Kennzahlen ---------- */
function workW(sets) { const v = sets.filter(s => int(s.r) > 0).map(s => num(s.w)); return v.length ? Math.max(...v) : 0; }
function score(type, sets) {
  if (type === 'time') return Math.max(0, ...sets.map(s => int(s.r)));
  if (type === 'ca') return Math.max(0, ...sets.map(s => num(s.v) * 1000 + int(s.r)));
  if (type === 'tr') { const t = Math.max(0, ...sets.filter(s => int(s.r) > 0).map(s => int(s.t))); return t * 1000 + Math.max(0, ...sets.filter(s => int(s.t) === t).map(s => int(s.r))); }
  const w = workW(sets);
  return w * 1000 + sum(sets.filter(s => num(s.w) === w).map(s => int(s.r)));
}
const usesWeight = (type, sets) => type === 'kg' || (type === 'bw' && sets.some(s => num(s.w) !== 0));
function metricLabel(type, sets) {
  if (!sets || !sets.length) return '–';
  if (type === 'kg') return fmtU(workW(sets));
  if (type === 'time') return Math.max(...sets.map(s => int(s.r))) + ' s';
  if (type === 'ca') return sum(sets.map(s => int(s.r))) + ' Min.';
  if (type === 'kt') { const w = workW(sets); return `${fmtU(w)} · ${Math.max(0, ...sets.filter(s => num(s.w) === w).map(s => int(s.r)))} s`; }
  if (type === 'tr') { const v = score(type, sets); return `${v % 1000} Wdh. in ${Math.floor(v / 1000)} s`; }
  const reps = sum(sets.map(s => int(s.r))); const w = workW(sets);
  return reps + ' Wdh.' + (w ? ' · ' + fmtSigned(w) : '');
}
function fmtSets(type, sets) {
  if (!sets || !sets.length) return '–';
  if (type === 'kg') { const u = unitAll(); return sets.map(s => `${fmtN(roundU(toU(num(s.w), u), u))}×${int(s.r)}`).join(' · ') + (u === 'lb' ? ' lb' : ''); }
  if (type === 'time') return sets.map(s => int(s.r)).join(' · ') + ' s';
  if (type === 'kt') { const u = unitAll(); return sets.map(s => `${fmtN(roundU(toU(num(s.w), u), u))} ${u} × ${int(s.r)} s`).join(' · '); }
  if (type === 'ca') return sets.map(s => [int(s.r) + ' Min.', s.v ? fmtN(num(s.v)) : '', s.u ? fmtN(num(s.u)) : ''].filter(Boolean).join(' / ')).join(' · ');
  if (type === 'tr') return sets.map(s => `${int(s.t)} s × ${int(s.r)}`).join(' · ');
  if (sets.some(s => num(s.w) !== 0)) return sets.map(s => `${int(s.r)}${num(s.w) ? ` × ${fmtSigned(num(s.w))}` : ''}`).join(' · ');
  return sets.map(s => int(s.r)).join(' · ') + ' Wdh.';
}
// Bewertungen pro Satz als Text („Passt · Am Limit · –“); alte Einträge haben eine Bewertung pro Übung
function feelText(en) {
  if (en.sets && en.sets.some(s => s.f)) return en.sets.map(s => feelLab(en.type, s.f) || '–').join(' · ');
  return en.feel ? FEEL[en.feel] : '';
}
// 3.9.3: Vergleich und Steigerung je Geräte-Art. Mit Gerät (g) zählen nur Einträge an dieser Art.
// 3.12: dazu Griff und Supersatz. Schlüssel „Gerät~Griff~n|s“ (xk), nur das Gerät geht weiter. Supersätze zählen nur gegen Supersätze.
const gOk = (h, k) => {
  if (!k) return true;
  const [g, r, s] = String(k).split('~'), kg = h.type === 'kg' || h.type === 'kt';
  return !(g && kg && (h.g || '') !== g) && !(r && (kg || h.type === 'bw') && (h.gr || '') !== r) && !(s === 'n' && h.ss) && !(s === 's' && !h.ss);
};
let VLAIM = '';   // 3.10: Verlauf je Ziel, gesetzt nur während viewExercise
const normalSessions = (p, id, type, g) => (st().hist[p][id] || []).filter(h => !h.deload && (!type || h.type === type) && gOk(h, g) && (!VLAIM || h.aim === VLAIM));
const lastAny = (p, id, g) => { const h = (st().hist[p][id] || []).filter(z => gOk(z, g)); return h.length ? h[h.length - 1] : null; };
const xg = x => (x && x.type === 'kg' ? gearOf(x) : '');
const xk = x => (x ? [xg(x), gripOf(x), x.ss ? 's' : 'n'].join('~') : '');
const hk = h => (h ? [h.type === 'kg' ? h.g || '' : '', h.gr || '', h.ss ? 's' : 'n'].join('~') : '');   // Schlüssel eines Verlaufseintrags

// 3.9.5: Rekord = neue geschätzte Maximalkraft des besten Satzes (wie Fortschritt im Verlauf, Epley mit Bewertung).
// Steigerung = besser als das letzte normale Training; mehrere Verbesserungen je Übung werden einzeln aufgeführt.
function improvements(e) {
  if (e.data.deload) return [];
  const out = [];
  (e.data.entries || []).forEach(en => {
    const all = (st().hist[e.person][en.exId] || []).filter(x => x.wid === e.id), own = all.find(x => x.sets === en.sets) || all.find(x => (x.gr || '') === (en.gr || '')) || all[0];
    const h = normalSessions(e.person, en.exId, en.type, hk(own));
    const i = h.indexOf(own);
    if (i <= 0 || !en.sets.length) return;
    const prev = h.slice(0, i), last = prev[prev.length - 1], me = h[i];
    const str = x => sessionStrength(x, null, e.person, undefined, true);   // 3.9.6: Rekorde nur aus Gewicht × Wdh., ohne Bewertung
    const pr = str(me) > Math.max(...prev.map(str)) + 1e-9;
    const labels = [];
    const done = ss => ss.filter(z => int(z.r) > 0);
    if (en.type === 'time') { const d = Math.max(...en.sets.map(s => int(s.r))) - Math.max(...last.sets.map(s => int(s.r))); if (d > 0) labels.push(`+${d} s`); }
    else if (en.type === 'tr') { const a = score('tr', en.sets), b = score('tr', last.sets), dt = Math.floor(a / 1000) - Math.floor(b / 1000); if (dt > 0) labels.push(`+${dt} s`); else if (a > b) labels.push(`+${a % 1000 - b % 1000} Wdh.`); }
    else {
      const w = workW(en.sets), dW = Math.round((w - workW(last.sets)) * 100) / 100, kg = w > 0 ? ` × ${fmtU(w)}` : '';
      if (dW > 0) labels.push(`+${fmtU(dW)}`);
      else if (dW === 0) {
        const top = ss => ss.filter(z => num(z.w) === w && int(z.r) > 0).map(z => int(z.r));
        const A = top(en.sets), B = top(last.sets), dMax = Math.max(0, ...A) - Math.max(0, ...B);
        if (dMax > 0) labels.push(`+${dMax} Wdh.${kg}`);
        else if (A.length <= B.length && sum(A) > sum(B)) labels.push(`+${sum(A) - sum(B)} Wdh.${kg}`);
      }
      const dN = done(en.sets).length - done(last.sets).length;
      if (dN > 0 && dW >= 0) labels.push(`+${dN} ${dN === 1 ? 'Satz' : 'Sätze'}`);
    }
    if (!labels.length && !pr) return;
    if (!labels.length) { const b = done(en.sets).reduce((a, z) => (num(z.w) * (1 + int(z.r) / 30) > num(a.w) * (1 + int(a.r) / 30) ? z : a)); labels.push(`Bester Satz ${fmtN(num(b.w))}×${int(b.r)}`); }
    out.push({ name: enName(en), exId: en.exId, labels, label: labels.join(' · '), pr });
  });
  return out;
}

/* ---------- Steigerung pro Satz ----------
   Grundlage ist das letzte normale Training (ohne Deload). Jeder Satz wird einzeln bewertet:
   Der schwächste Arbeitssatz entscheidet über die Steigerung, ein eingebrochener letzter Satz bekommt ein Back-off.
   Die Steigerung richtet sich nach ca. 2,5 % der Last, gerundet auf die Stufe aus dem Plan (mindestens eine Stufe). */
const kgLabel = d => `${d > 0 ? '+' : '−'}${fmtN(Math.abs(d))} KG`;
function setRange(list) {
  const n = list.map(j => j + 1);
  if (n.length === 1) return String(n[0]);
  const cont = n.every((v, i) => i === 0 || v === n[i - 1] + 1);
  return cont ? `${n[0]}–${n[n.length - 1]}` : n.slice(0, -1).join(', ') + ' und ' + n[n.length - 1];
}
// Geschätzte Maximalkraft einer Einheit (Epley mit geschätzten Wiederholungen im Tank)
// Körpergewichtsübungen: mit einem festen Bezugsgewicht (nicht angezeigt), damit Zu- oder Abnehmen nichts verfälscht
const bwRef = (p, when) => bwAt(p, when || new Date()) ?? 80;
function sessionStrength(h, x, p, ref, raw) {
  const idx = h.sets.map((s, j) => j).filter(j => int(h.sets[j].r) > 0);
  if (!idx.length) return 0;
  if (h.type === 'time') return Math.max(...idx.map(j => int(h.sets[j].r)));
  if (h.type === 'kt') return Math.max(...idx.map(j => num(h.sets[j].w) * int(h.sets[j].r)));   // 3.11: Gewicht × Sekunden
  if (h.type === 'ca') return Math.max(...idx.map(j => int(h.sets[j].r) * (num(h.sets[j].v) || 1)));   // 3.11: Minuten × Tempo/Watt/Stufe
  if (h.type === 'tr') return Math.max(...idx.map(j => int(h.sets[j].t) ? int(h.sets[j].r) / int(h.sets[j].t) * 60 : 0));
  const body = h.type === 'bw' ? (ref ?? bwRef(p || h.person)) : 0;
  return Math.max(...idx.map(j => {
    const s = h.sets[j], load = h.type === 'bw' ? body + num(s.w) : num(s.w);
    return load * (1 + (int(s.r) + (raw ? 0 : (RIR[setFeel(h, j)] ?? RIR.passt))) / 30);
  }));
}
function isPlateau(h, x, p) {
  if (h.length < 4) return false;
  const v = h.map(s => sessionStrength(s, x, p));
  const before = Math.max(...v.slice(0, -3));
  return before > 0 && v.slice(-3).every(y => y <= before * 1.005);
}
// Vorschlag für das nächste Training: Hinweistext und Gewicht pro Satz (mit Markierung und Label am Gewichtsfeld)
// Bewertungsgrundlage einer Einheit: Bonus-Sätze zählen nicht, ein wiederholter Satz ersetzt den davor
function evalSess(sess) {
  const sets = sess.sets.filter((st_, j) => st_.a !== 'b' && !(sess.sets[j + 1] && sess.sets[j + 1].a === 'r'));
  return { ...sess, sets };
}
const rmOf = (sess, ...keys) => (sess.rm || []).filter(r => keys.includes(r)).length;
/* Zeit + Wdh.: erst die Zeit in der Spanne steigern (+5 s, alle locker +10 s), oben angekommen mehr Wiederholungen.
   Halten bei Stopp vor Ablauf, „Am Limit“, Erschöpfung oder Schmerzen; zweimal nicht geschafft: −5 s. */
function planTr(x, h, n) {
  const mk = (t, kind, hint, lab = '', m = '') => ({ kind, hint, base: t, tt: t, sets: Array.from({ length: n }, () => ({ w: t, mk: m, lab })) });
  if (!h.length) return mk(x.min, 'new', `Erstes Mal: ${x.min} s pro Satz, so viele saubere Wiederholungen wie möglich.`);
  const evalOf = sess => sess.sets.filter(st_ => int(st_.r) > 0);
  const tOf = sess => int(sess.tt) || Math.max(0, ...evalOf(sess).map(st_ => int(st_.t)));
  const okOf = sess => { const ss = evalOf(sess), t = tOf(sess); return ss.length > 0 && ss.every(st_ => int(st_.t) >= t); };
  const last = h[h.length - 1], ls = evalOf(last);
  if (!ls.length) return mk(x.min, 'new', `Ziel: ${x.min} s pro Satz.`);
  const T = Math.min(Math.max(tOf(last), x.min), x.max);
  const complete = ls.length >= x.sets - rmOf(last, 'zeit', 'geraet');
  const feels = ls.map((st_, j) => setFeel({ ...last, sets: ls }, j));
  const limit = feels.includes('limit') || rmOf(last, 'erschoepft') > 0;
  const allLocker = feels.every(easyFeel);
  const minR = Math.min(...ls.map(st_ => int(st_.r)));
  const prev = h.length > 1 ? h[h.length - 2] : null, ps = prev ? evalOf(prev) : [];
  const dropped = !!prev && tOf(prev) === tOf(last) && ps.length > 0 && minR < Math.min(...ps.map(st_ => int(st_.r))) * 0.8;
  const failNow = !okOf(last) || dropped, failPrev = !!prev && !okOf(prev);
  const days = (Date.now() - new Date(last.ts)) / 864e5;
  const down = t => mk(t, 'down', '', `↓ −${T - t} S`, 'down');
  if (rmOf(last, 'schmerz')) return mk(T, 'hold', `Letztes Mal Schmerzen angegeben. Heute wieder ${T} s, vorsichtig starten und im Zweifel früher stoppen.`);
  if (days >= PAUSE_DAYS && T > x.min) { const r = down(Math.max(x.min, T - 5)); r.hint = `Länger nicht trainiert. Heute ${r.base} s zum Wiedereinstieg.`; return r; }
  if (failNow && failPrev && T > x.min) { const r = down(Math.max(x.min, T - 5)); r.hint = `Zweimal nicht ganz geschafft. Heute ${r.base} s und neu aufbauen.`; return r; }
  if (failNow) return mk(T, 'hold', dropped ? `Die Wiederholungen sind letztes Mal eingebrochen. Heute wieder ${T} s.` : `Letztes Mal nicht ganz durchgehalten. Heute wieder ${T} s.`);
  if (limit) return mk(T, 'hold', `Volle Zeit geschafft, aber am Limit. Heute wieder ${T} s, Ziel: mehr als ${minR} Wdh. im schwächsten Satz.`);
  if (!complete) return mk(T, 'hold', `Nicht alle Sätze gemacht. Heute wieder ${T} s.`);
  if (T < x.max) {
    const t = Math.min(x.max, T + (allLocker ? 10 : 5));
    return mk(t, 'up', allLocker ? `Alle Sätze locker durchgezogen. Heute ${t} s.` : `Alle Sätze voll durchgezogen. Heute ${t} s.`, `↑ +${t - T} S`, 'up');
  }
  const top = h.slice(-3).filter(sess => tOf(sess) >= x.max);
  const stuck = top.length === 3 && evalOf(top[2]).length && Math.min(...evalOf(top[2]).map(st_ => int(st_.r))) <= Math.min(...evalOf(top[0]).map(st_ => int(st_.r)));
  if (stuck && allLocker) return mk(T, 'hold', `Bei ${x.max} s und alle Sätze locker. Zeit für eine längere Spanne im Plan oder eine schwerere Variante.`);
  return mk(T, 'hold', `Bei ${x.max} s angekommen. Ziel: ${minR + 1} Wdh. im schwächsten Satz.`);
}
/* 3.9.9.3: Reine Zeitübungen (Plank, Seitstütz, L-Sit …): Zielzeit steigt, wenn alle Sätze voll gehalten wurden.
   „5–10s“ übrig → +5 s, alle „+15s“ → +10 s, „5s“ oder „Limit“ → halten, Abbruch vor Ablauf zählt als Limit,
   zweimal nicht geschafft → −5 s. Oben in der Spanne: schwerere Variante statt immer länger halten (McGill 2010, Core-Training).
   Feste Sekunden-Schritte belegt keine Studie; +5 s ist ein vorsichtiger Startwert, der mit der Rückrechnung geprüft wird. */
function planTime(x, h, n) {
  const mk = (t, kind, hint, lab = '', m = '') => ({ kind, hint, base: t, tt: t, sets: Array.from({ length: n }, () => ({ w: null, mk: m, lab })) });
  const both = SIDE_HOLD.has(x.id) ? ' je Seite' : '';
  if (!h.length) return mk(x.min, 'new', `Erstes Mal: ${x.min} s${both} pro Satz.`);
  const evalOf = sess => sess.sets.filter(st_ => int(st_.r) > 0);
  // Zielzeit des Trainings: gespeichert ab 3.9.9.3, vorher der längste Satz
  const tOf = sess => int(sess.tt) || Math.max(0, ...evalOf(sess).map(st_ => int(st_.r)));
  const okOf = sess => { const ss = evalOf(sess), t = tOf(sess); return ss.length > 0 && ss.every(st_ => int(st_.r) >= t - 1); };
  const last = h[h.length - 1], ls = evalOf(last);
  if (!ls.length) return mk(x.min, 'new', `Ziel: ${x.min} s${both} pro Satz.`);
  const T = Math.min(Math.max(tOf(last), x.min), x.max);
  const complete = ls.length >= x.sets - rmOf(last, 'zeit', 'geraet');
  const feels = ls.map((st_, j) => setFeel({ ...last, sets: ls }, j));
  const limit = feels.includes('limit') || rmOf(last, 'erschoepft') > 0;
  const allBig = feels.every(f => f === 'a4'), allEasy = feels.every(f => f === 'a4' || f === 'locker' || f === '');
  const prev = h.length > 1 ? h[h.length - 2] : null;
  const failNow = !okOf(last), failPrev = !!prev && !okOf(prev);
  const days = (Date.now() - new Date(last.ts)) / 864e5;
  const down = t => mk(t, 'down', '', `↓ −${T - t} S`, 'down');
  if (rmOf(last, 'schmerz')) return mk(T, 'hold', `Letztes Mal Schmerzen angegeben. Heute wieder ${T} s${both}, im Zweifel früher stoppen.`);
  if (days >= PAUSE_DAYS && T > x.min) { const r = down(Math.max(x.min, T - 5)); r.hint = `Länger nicht trainiert. Heute ${r.base} s${both} zum Wiedereinstieg.`; return r; }
  // 3.9.9.3: unter der Untergrenze gestoppt (zweimal, beim ersten Mal einmal) → leichtere Stufe anbieten
  const under = sess => evalOf(sess).some(st_ => int(st_.r) < x.min);
  if (VAR_PREV[x.id] && under(last) && (h.length === 1 || (prev && under(prev)))) { const r = mk(x.min, 'hold', `Unter der Untergrenze gestoppt: mit einer leichteren Stufe baust du sauber auf.`); r.vdir = 'down'; return r; }
  if (failNow && failPrev && T > x.min) { const r = down(Math.max(x.min, T - 5)); r.hint = `Zweimal nicht ganz gehalten. Heute ${r.base} s${both} und neu aufbauen.`; return r; }
  if (failNow) return mk(T, 'hold', `Letztes Mal nicht ganz gehalten. Heute wieder ${T} s${both}.`);
  if (!complete) return mk(T, 'hold', `Nicht alle Sätze gemacht. Heute wieder ${T} s${both}.`);
  if (limit) return mk(T, 'hold', `Volle Zeit gehalten, aber am Limit. Heute wieder ${T} s${both}.`);
  if (T < x.max && allEasy) {
    const t = Math.min(x.max, T + (allBig ? 10 : 5));
    return mk(t, 'up', allBig ? `Alle Sätze mit mehr als 15 s Reserve. Heute ${t} s${both}.` : `Alle Sätze voll gehalten. Heute ${t} s${both}.`, `↑ +${t - T} S`, 'up');
  }
  if (T < x.max) return mk(T, 'hold', `Knapp gehalten. Heute wieder ${T} s${both}, nächstes Mal mehr.`);
  const r = mk(T, 'hold', VAR_NEXT[x.id] ? 'Obergrenze erreicht: Zeit für die nächste Stufe statt länger halten.' : 'Obergrenze erreicht: Halte die Zeit oder hebe die Spanne im Plan an.'); r.vdir = 'up'; return r;
}
/* 3.11: Gewicht × Zeit (Ziel Ausdauer, Manu 24.12.): Spanne 45–90 s. Erst steigt die Zeit (+5 s, alle „+15s“ +10 s),
   an der Obergrenze +1 Stufe und die Zeit geht zurück auf die Untergrenze. Startgewicht 60 % des letzten Wiederholungs-Gewichts
   (Kraftausdauer-Bereich 40–60 % 1RM, ACSM 2009). Abbruch vor Ablauf zählt als Limit, zweimal nicht gehalten → −10 s. */
function planKt(x, p, n) {
  const g = xk(x), step = stepOf(x);
  const mk = (w, t, kind, hint, lab = '', m = '') => ({ kind, hint, base: w, tt: t, sets: Array.from({ length: n }, () => ({ w, mk: m, lab })) });
  const h = normalSessions(p, x.id, 'kt', g).map(evalSess).map(z => ({ ...z, sets: z.sets.filter(q => int(q.r) > 0) })).filter(z => z.sets.length);
  if (!h.length) {
    const kg = normalSessions(p, x.id, 'kg', g).map(z => z.sets.filter(q => int(q.r) > 0 && num(q.w) > 0)).filter(z => z.length).pop();
    if (kg) { const w = Math.max(step, roundTo(Math.max(...kg.map(q => num(q.w))) * 0.6, step)); return mk(w, x.min, 'new', `Gewicht × Zeit: ${fmtN(w)} kg sind 60 % deines letzten Gewichts. Halte ${x.min} s gleichmäßig durch.`); }
    return mk(null, x.min, 'new', `Gewicht × Zeit: Nimm ein leichtes Gewicht und bewege es ${x.min} s gleichmäßig.`);
  }
  const last = h[h.length - 1], ls = last.sets, W = Math.max(...ls.map(q => num(q.w)));
  const tOf = z => int(z.tt) || Math.max(0, ...z.sets.map(q => int(q.r)));
  const T = Math.min(Math.max(tOf(last), x.min), x.max);
  const okOf = z => { const t = tOf(z), w = Math.max(...z.sets.map(q => num(q.w))); return z.sets.filter(q => num(q.w) === w).every(q => int(q.r) >= t - 1); };
  const feels = ls.map((q, j) => setFeel(last, j));
  const limit = feels.includes('limit') || rmOf(last, 'erschoepft') > 0;
  const allBig = feels.every(f => f === 'a4'), allEasy = feels.every(f => f === 'a4' || f === 'locker' || f === '');
  const complete = ls.length >= x.sets - rmOf(last, 'zeit', 'geraet');
  const prev = h.length > 1 ? h[h.length - 2] : null, failNow = !okOf(last), failPrev = !!prev && !okOf(prev);
  if (rmOf(last, 'schmerz')) return mk(W, T, 'hold', `Letztes Mal Schmerzen angegeben. Heute wieder ${fmtN(W)} kg für ${T} s, im Zweifel früher stoppen.`);
  if (failNow && failPrev) {
    if (T > x.min) { const t = Math.max(x.min, T - 10); return mk(W, t, 'down', `Zweimal nicht ganz gehalten. Heute ${t} s und neu aufbauen.`, `↓ −${T - t} S`, 'down'); }
    const w = Math.max(0, roundTo(W - step, step)); return mk(w, x.min, 'down', `Zweimal nicht ganz gehalten. Heute eine Stufe leichter.`, '↓ ' + kgLabel(w - W), 'down');
  }
  if (failNow) return mk(W, T, 'hold', `Letztes Mal nicht ganz gehalten. Heute wieder ${T} s.`);
  if (!complete) return mk(W, T, 'hold', `Nicht alle Sätze gemacht. Heute wieder ${T} s.`);
  if (limit) return mk(W, T, 'hold', `Volle Zeit gehalten, aber am Limit. Heute wieder ${T} s.`);
  if (!allEasy) return mk(W, T, 'hold', `Knapp gehalten. Heute wieder ${T} s, nächstes Mal mehr.`);
  if (T < x.max) { const t = Math.min(x.max, T + (allBig ? 10 : 5)); return mk(W, t, 'up', allBig ? `Alle Sätze mit mehr als 15 s Reserve. Heute ${t} s.` : `Alle Sätze voll gehalten. Heute ${t} s.`, `↑ +${t - T} S`, 'up'); }
  const w = roundTo(W + step, step);
  return mk(w, x.min, 'up', `Obergrenze ${x.max} s erreicht: eine Stufe schwerer, die Zeit beginnt wieder bei ${x.min} s.`, '↑ ' + kgLabel(w - W), 'up');
}
/* 3.11: Cardio. Erst die Dauer bis zur Obergrenze, höchstens +10 % gegenüber der Woche davor (Buist et al. 2008 / Nielsen 2014:
   die 10-%-Regel ist ein vorsichtiger Richtwert). Oben angekommen und „Locker“ oder „Gut“ → nächste Stufe, Dauer bleibt. */
function planCa(x, h, n) {
  const [lk, ls_, ln] = caL(x);
  const mk = (t, kind, hint, vals = {}) => ({ kind, hint, base: null, tt: t, sets: Array.from({ length: n }, () => ({ w: null, mk: '', lab: '', r: t, ...vals })) });
  const evalOf = z => z.sets.filter(q => int(q.r) > 0);
  if (!h.length || !evalOf(h[h.length - 1]).length) return mk(x.min, 'new', `Erstes Mal: ${x.min} Min. in einem Tempo, bei dem du dich noch unterhalten kannst.`);
  // 3.11.4: maßgeblich ist der längste Durchgang. Ein kurzer Durchgang zum Einrollen davor gibt weder Stufe noch Bewertung vor.
  const last = h[h.length - 1], ls = evalOf(last), q0 = ls.reduce((a, q) => (int(q.r) > int(a.r) ? q : a));
  const T = Math.max(...ls.map(q => int(q.r))), vals = { v: q0.v || '', u: q0.u || '' };
  const f = setFeel(last, last.sets.indexOf(q0)), easy = f === 'a4' || f === 'locker';
  const wk = Date.now() - 7 * 864e5, older = h.filter(z => new Date(z.ts) < wk).pop();
  const ref = older ? Math.max(...evalOf(older).map(q => int(q.r)), 1) : Math.max(...evalOf(h[0]).map(q => int(q.r)), 1);
  if (rmOf(last, 'schmerz')) return mk(T, 'hold', `Letztes Mal Schmerzen angegeben. Heute wieder ${T} Min., ruhig angehen.`, vals);
  if (f === 'limit') return mk(T, 'hold', `Letztes Mal am Limit. Heute wieder ${T} Min. auf derselben Stufe.`, vals);
  if (T < x.max) {
    const t = Math.min(x.max, Math.max(ref + 1, Math.floor(ref * 1.1)));
    if (t <= T) return mk(T, 'hold', `Diese Woche schon +10 % Dauer. Heute wieder ${T} Min.`, vals);
    return mk(t, 'up', `Dauer zuerst: heute ${t} Min. (+${t - T}).`, vals);
  }
  if (!easy) return mk(T, 'hold', `Bei ${x.max} Min. angekommen. Wenn es sich locker anfühlt, steigt nächstes Mal die Stufe.`, vals);
  const cur = num(q0[lk]), nv = cur ? fmtN(Math.round((cur + ls_) * 10) / 10) : '';
  return mk(T, 'up', nv ? `${x.max} Min. locker geschafft: heute ${ln} ${nv} (+${fmtN(ls_)}).` : `${x.max} Min. locker geschafft: heute eine Stufe höher.`, { ...vals, [lk]: nv || vals[lk] });
}
/* ---------- Fortschritt 3.2 ----------
   Stufen: Langhantel und Körpergewicht immer + Stufe aus dem Plan. Maschinen und Kurzhanteln: nächstes bereits eingetragenes
   Gewicht (höchstens zwei Stufen entfernt), sonst bleibt das Feld leer mit „↑ letztes Gewicht“ und wird beim Eintragen gelernt.
   Neue Stufe: Satz an der Obergrenze und „locker“ oder zweimal „passt“ (ohne Bewertung = passt). „Limit“ hält.
   Ausgleich: leichtere Sätze holen auf, die schwersten halten (Toleranz eine Stufe); nach 3 Trainings ohne Ausgleich steigt jeder Satz für sich.
   Wiederholungen: Summe der Sätze mit gleichem Gewicht + 1, gleichmäßig verteilt, als Mindestziel. */
// 3.4: Gerät je Übung. 3.9.3: Bibliothek nach Bewegungen. Eine Übung ist eine Bewegung, das Gerät wählt man dazu.
// Neun Geräte-Arten. „ma“ (bis 3.9.2 „Maschine / Kabel“) gibt es nicht mehr: alte Angaben werden je Bewegung zu Kabel oder Maschine.
const GEAR = [['lh', 'Langhantel'], ['sz', 'SZ-Stange'], ['smith', 'Smith'], ['kh', 'Kurzhantel'], ['kb', 'Kettlebell'], ['pm', 'Scheiben'], ['st', 'Steckgewicht'], ['ca', 'Kabel'], ['bw', 'Körpergewicht']];
const GEAR_KEYS = GEAR.map(g => g[0]);
// Geräte-Arten je Bewegung, die erste ist der Standard (Zuordnungsliste „BUILT · Bibliothek nach Bewegungen“, 15.12.2026)
const LIB_GEARS = (() => {
  const g = {
    'lh kh smith': 'bankdruecken negativbank lh-rudern rdl',
    'kh lh smith pm': 'schraegbank shrugs',
    'st pm': 'brustpresse maschinenrudern',
    'ca kh': 'kabelflys facepulls',
    'st': 'butterfly beinstrecker beinbeuger beinbeuger-sitzend',
    'st ca': 'abduktoren adduktoren',   // 3.9.9: Kabel als zweite Geräteart (Manu 20.12.)
    'kh sz ca': 'pullover',
    'ca kh sz': 'ueberkopf-trizeps',
    'ca': 'trizeps-seil trizeps-stange kabelrudern kabel-pullover kabel-crunch pallof holzhacker',
    'sz lh kh': 'french-press',
    'lh smith kh': 'enges-bankdruecken',
    'kh ca': 'kickbacks kh-rudern hammer-curls',
    'kh lh smith st pm': 'schulterdruecken',
    'lh kh': 'military-press kreuzheben',
    'kh ca st': 'seitheben reverse-flys',
    'kh lh ca': 'frontheben rear-delt-rudern',
    'lh sz kh ca': 'aufrechtes-rudern',
    'ca st pm': 'latzug latzug-eng',
    'lh pm': 't-bar-rudern',
    'sz lh kh ca': 'sz-curls',
    'kh': 'schraegbank-curls konzentrationscurls',
    'sz kh ca st': 'scott-curls',
    'sz lh ca': 'reverse-curls',
    'kh lh sz': 'handgelenk-curls',
    'lh smith pm': 'kniebeugen hip-thrust',
    'lh smith': 'frontkniebeugen',
    'kh kb': 'goblet-squat',
    'pm st': 'beinpresse wadenheben-sitzend',
    'pm': 'hackenschmidt',
    'kh lh smith': 'ausfallschritte bulgarian',
    'kh lh': 'step-ups',
    'st smith pm': 'wadenheben',
    'kb kh': 'kb-swings'
  };
  const o = {}; Object.entries(g).forEach(([k, v]) => v.split(' ').forEach(id => { o[id] = k.trim().split(' '); })); return o;
})();
// Zusammengelegte Übungen: alte Kennung → [Bewegung, Gerät]. Verlauf, Pläne und Trainings ziehen beim Aufbau um, der Log bleibt unverändert.
const LIB_MOVE = { 'kh-bankdruecken': ['bankdruecken', 'kh'], 'lh-schraegbank': ['schraegbank', 'lh'], 'kh-flys': ['kabelflys', 'kh'], 'seitheben-kabel': ['seitheben', 'ca'], 'kh-curls': ['sz-curls', 'kh'], 'kabel-curls': ['sz-curls', 'ca'] };
// 3.12: dieselbe Bewegung mit anderem Griff: alte Kennung → [Bewegung, , Griff]. Das Gerät bleibt, der Griff trennt die Verläufe.
Object.assign(LIB_MOVE, { 'enges-bankdruecken': ['bankdruecken', '', 'eng'], 'latzug-eng': ['latzug', '', 'ruder'], 'klimmzuege-eng': ['klimmzuege', '', 'unter'], 'diamant-liegestuetze': ['liegestuetze', '', 'eng'], 'trizeps-stange': ['trizeps-seil', '', 'stange'] });
Object.entries(LIB_MOVE).forEach(([id, [, g]]) => { if (g) LIB_GEARS[id] = [g]; });
const GEAR_DEFAULT = Object.fromEntries(Object.entries(LIB_GEARS).map(([id, l]) => [id, l[0]]));
// Passende Geräte-Arten einer Übung; eigene Übungen erben die Arten ihrer Vorlage (x.tpl), sonst alle
const gearsOf = x => (x && (LIB_GEARS[x.id] || LIB_GEARS[x.tpl])) || GEAR_KEYS.filter(k => k !== 'bw');
// Gerät einer Angabe vor 3.9.3 lesen: „ma“ wird je Bewegung zu Kabel oder Maschine (was zuerst in der Liste steht)
function gearFix(id, g) {
  if (g !== 'ma') return GEAR_KEYS.includes(g) ? g : '';
  const l = LIB_GEARS[id] || [];
  return l.find(k => k === 'ca' || k === 'st') || 'st';
}
// „an der Langhantel“, „am Kabel“ …
const GEAR_DAT = { lh: 'der Langhantel', sz: 'der SZ-Stange', smith: 'der Smith-Maschine', kh: 'der Kurzhantel', kb: 'der Kettlebell', pm: 'der Maschine mit Scheiben', st: 'der Maschine', ca: 'Kabel', bw: 'Körpergewicht' };
const gearDat = g => (g === 'ca' ? 'am Kabel' : g === 'bw' ? 'mit Körpergewicht' : 'an ' + (GEAR_DAT[g] || 'diesem Gerät'));
const gearOf = x => gearFix(x.id, x.gear) || GEAR_DEFAULT[x.id] || GEAR_DEFAULT[x.tpl] || (x.type === 'kg' ? '' : 'bw');
/* ---------- 3.12: Griffe und Aufsätze (Konzept 01./02.01.2027) ----------
   Jeder Griff hat eigenen Verlauf, eigene Rekorde und, wo er die Arbeit verschiebt, eigene Muskeln. Der erste Griff ist der Standard;
   Einträge ohne Angabe zählen dazu. Gespeichert als „grip“ im Plan und „gr“ am Eintrag.
   Muskeln je Griff sind Startwerte, die Belege sind dünn: Bankdrücken Griffweite (Saeterbakken et al. 2021, PMC8296276),
   Latzug Griffvarianten (PMC12452428), Griffweite und Unterarmhaltung am Latzug (Penn State), Kabelrudern (johk.pl/?p=9499),
   Aufrechtes Rudern (PubMed 22362088), Klimmzug-Griffe (PubMed 28011412), Kreuzgriff (Beggs 2011). */
const gIc = d => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const GEAR_SVG = {
  lh: gIc('<path d="M2 12h20"/><rect x="5" y="6" width="3" height="12" rx="1"/><rect x="16" y="6" width="3" height="12" rx="1"/>'),
  sz: gIc('<path d="M2 12h2"/><path d="M20 12h2"/><rect x="4" y="7" width="2.5" height="10" rx="1.1"/><rect x="17.5" y="7" width="2.5" height="10" rx="1.1"/><path d="M6.5 12L8.5 10l2.5 4 1-1.5 1 1.5 2.5-4 2 2"/>'),
  kh: gIc('<g transform="rotate(-45 12 12)"><path d="M9 12h6"/><rect x="4" y="6.5" width="5" height="11" rx="1.6"/><rect x="15" y="6.5" width="5" height="11" rx="1.6"/></g>'),
  kb: gIc('<path d="M8.2 10.2 7.4 6.4A2.4 2.4 0 0 1 9.8 3.5h4.4a2.4 2.4 0 0 1 2.4 2.9l-.8 3.8"/><circle cx="12" cy="15" r="6"/>'),
  smith: gIc('<path d="M6 3v18M18 3v18"/><path d="M2 12h20"/><path d="M3.5 21h5M15.5 21h5"/>'),
  pm: gIc('<path d="M4 4v16"/><path d="M4 12h16"/><rect x="8" y="4" width="3.5" height="16" rx="1.5"/><rect x="13" y="7" width="3" height="10" rx="1.3"/>'),
  st: gIc('<rect x="3.5" y="3" width="12" height="4.6" rx="1.3"/><rect x="3.5" y="9.7" width="12" height="4.6" rx="1.3"/><rect x="3.5" y="16.4" width="12" height="4.6" rx="1.3"/><path d="M15.5 12h5"/><path d="M20.5 10v4"/>'),
  ca: gIc('<circle cx="8.5" cy="7" r="4.5"/><circle cx="8.5" cy="7" r="1.2" fill="currentColor" stroke="none"/><path d="M13 7v8"/><path d="M13 15l-3.5 5.5h7z"/>'),
  bw: gIc('<circle cx="12" cy="4.8" r="2.3"/><path d="M5 9.5h14M12 9.5V15M12 15l-3.5 6M12 15l3.5 6"/>')
};
const GRIPS = {
  normal: ['Normal', gIc('<path d="M2 5h20"/><circle cx="12" cy="18.5" r="2.8" fill="currentColor" stroke="none"/><path d="M5.5 5 4.5 13.5 7.5 20M18.5 5 19.5 13.5 16.5 20"/>')],
  eng: ['Eng', gIc('<path d="M2 5h20"/><circle cx="12" cy="18.5" r="2.8" fill="currentColor" stroke="none"/><path d="M10 5 6 13.5 7.5 20M14 5 18 13.5 16.5 20"/>')],
  breit: ['Breit', gIc('<path d="M2 5h20"/><circle cx="12" cy="18.5" r="2.8" fill="currentColor" stroke="none"/><path d="M3 5 3 13.5 7.5 20M21 5 21 13.5 16.5 20"/>')],
  ober: ['Obergriff', gIc('<path d="M2 4h20"/><circle cx="12" cy="9.5" r="2.6" fill="currentColor" stroke="none"/><path d="M4.5 4 6 11.5l6 3.5 6-3.5L19.5 4M12 15v6.5"/>')],
  unter: ['Untergriff', gIc('<path d="M2 10.5h20"/><circle cx="12" cy="4.8" r="2.8" fill="currentColor" stroke="none"/><path d="M8 10.5 6 17.5l6-2 6 2-2-7M12 15.5v6"/>')],
  parh: ['Parallelgriff', gIc('<path d="M6 2v6M18 2v6" stroke-width="3.6"/><path d="M6 4h12"/><circle cx="12" cy="10.5" r="2.5" fill="currentColor" stroke="none"/><path d="M6 8v4.5l6 3.2 6-3.2V8M12 15.7v6"/>')],
  oberst: ['Obergriff', gIc('<circle cx="12" cy="4" r="2.6" fill="currentColor" stroke="none"/><path d="M2 15h20M8 9h8M8 9l-2 6M16 9l2 6"/><path d="M3.8 18.5 6 21l2.2-2.5M15.8 18.5 18 21l2.2-2.5"/>')],
  kreuz: ['Kreuzgriff', gIc('<circle cx="12" cy="4" r="2.6" fill="currentColor" stroke="none"/><path d="M2 15h20M8 9h8M8 9l-2 6M16 9l2 6"/><path d="M3.8 18.5 6 21l2.2-2.5M15.8 21 18 18.5l2.2 2.5"/>')],
  lat: ['Latstange', gIc('<path d="M12 2.5v4"/><path d="M2 13.5 6 7h12l4 6.5"/>')],
  stange: ['Stange', gIc('<path d="M12 4v6"/><rect x="2" y="10" width="20" height="4.6" rx="2.3"/>')],
  szk: ['SZ-Stange', gIc('<path d="M12 2.5v4"/><path d="M2 11h3.5l3 5 3.5-6 3.5 6 3-5H22"/>')],
  seil: ['Seil', gIc('<path d="M12 2.5v4"/><path d="M12 6.5C7 6.5 7 12 6.5 16.5M12 6.5c5 0 5 5.5 5.5 10"/><circle cx="6.3" cy="18.8" r="2.4" fill="currentColor" stroke="none"/><circle cx="17.7" cy="18.8" r="2.4" fill="currentColor" stroke="none"/>')],
  v: ['V-Griff', gIc('<path d="M12 2.5v4"/><path d="M12 6.5 5.5 17.5M12 6.5l6.5 11"/><path d="M2.8 15.9l5.4 3.2M21.2 15.9l-5.4 3.2"/>')],
  ruder: ['Rudergriff', gIc('<path d="M12 3 8 11.5M12 3l4 8.5"/><rect x="5.8" y="11.5" width="4.4" height="9.5" rx="2.2"/><rect x="13.8" y="11.5" width="4.4" height="9.5" rx="2.2"/>')],
  parallel: ['Parallelgriff', gIc('<path d="M12 2.5v4"/><path d="M4 6.5h16"/><rect x="2" y="6.5" width="4.6" height="12" rx="2.2"/><rect x="17.4" y="6.5" width="4.6" height="12" rx="2.2"/>')],
  ein: ['Einhandgriff', gIc('<path d="M12 3 6 15M12 3l6 12"/><rect x="3.5" y="15" width="17" height="4.8" rx="2.4"/>')]
};
// Griffe unabhängig vom Gerät / am Kabel / an der Langhantel
const GRIP_FIX = { bankdruecken: ['normal', 'eng'], schraegbank: ['normal', 'eng'], brustpresse: ['normal', 'eng'], liegestuetze: ['normal', 'eng'], klimmzuege: ['ober', 'breit', 'unter', 'parh'], maschinenrudern: ['eng', 'breit'],
  'trizeps-seil': ['seil', 'stange', 'v', 'szk', 'ein'], kabelrudern: ['ruder', 'parallel', 'lat', 'stange', 'seil', 'ein'], 'kabel-pullover': ['stange', 'seil', 'lat'], 'kabel-crunch': ['seil', 'lat'], pallof: ['ein', 'seil'], holzhacker: ['ein', 'seil'] };
const GRIP_CA = { latzug: ['lat', 'ruder', 'parallel', 'unter', 'ein'], 'ueberkopf-trizeps': ['seil', 'stange', 'szk', 'v', 'ein'], 'sz-curls': ['stange', 'szk', 'ein'], 'scott-curls': ['szk', 'stange', 'ein'], 'reverse-curls': ['stange', 'szk'], pullover: ['stange', 'seil'], 'rear-delt-rudern': ['seil', 'parallel', 'ein'], 'aufrechtes-rudern': ['stange', 'szk', 'seil'], frontheben: ['ein', 'stange', 'seil'], facepulls: ['seil', 'ein'] };
const GRIP_LH = ['oberst', 'kreuz'], GRIP_LH_IDS = new Set(['kreuzheben', 'rdl', 'shrugs']), LATZUG_M = ['breit', 'eng', 'unter'];
const gripId = x => { const id = (LIB_MOVE[x.id] || [x.id])[0]; return [id, x.tpl].find(k => k && (GRIP_FIX[k] || GRIP_CA[k] || GRIP_LH_IDS.has(k))) || ''; };
// Griffe einer Übung an ihrem Gerät (g überschreibt das Gerät)
function gripsOf(x, g) {
  if (!x || (x.type && x.type !== 'kg' && x.type !== 'bw')) return [];
  const k = gripId(x); if (!k) return [];
  if (GRIP_FIX[k]) return GRIP_FIX[k];
  const q = g || gearOf(x);
  return GRIP_CA[k] && q === 'ca' ? GRIP_CA[k] : k === 'latzug' ? LATZUG_M : q === 'lh' && GRIP_LH_IDS.has(k) ? GRIP_LH : [];
}
// Derselbe Griff heißt am Latzug je nach Gerät anders: Latstange = breit, Rudergriff = eng
const GRIP_SAME = { ruder: 'eng', eng: 'ruder', lat: 'breit', breit: 'lat' };
function gripFix(x, gr, g) { const l = gripsOf(x, g); return !l.length ? '' : l.includes(gr) ? gr : gripId(x) === 'latzug' && l.includes(GRIP_SAME[gr]) ? GRIP_SAME[gr] : l[0]; }
// Griff im Eintrag: meiner (mg) vor dem der Crew (grip), sonst aus der alten Kennung
const gripRaw = x => x.mg || x.grip || (LIB_MOVE[x.id] || [])[2] || '';
const gripOf = x => (x ? gripFix(x, gripRaw(x)) : '');
const gk = x => gripCanon(x, gripRaw(x));   // '' = Standard
const exName = x => x.name + gripTail(x);
// Übung eines Tages wiederfinden: gleiche Kennung und gleicher Griff, sonst die Kennung allein
const exIx = (list, id, gr) => { const i = list.findIndex(x => x.id === id && (gr == null || gripOf(x) === gr)); return i >= 0 ? i : list.findIndex(x => x.id === id); };
const gripDef = x => { const k = gripId(x); return !k ? '' : (GRIP_FIX[k] || GRIP_CA[k] || GRIP_LH)[0]; };
// Einheitliche Angabe für Plan und Vergleich: leer = Standard, am Latzug immer die Kabel-Namen
function gripCanon(x, gr) { if (!gr || !gripId(x)) return ''; const c = gripId(x) === 'latzug' && (gr === 'eng' || gr === 'breit') ? GRIP_SAME[gr] : gr; return c === gripDef(x) ? '' : c; }
const gripLabel = gr => (GRIPS[gr] || [''])[0];
const gripTail = x => (gripCanon(x, gripOf(x)) ? ' · ' + gripLabel(gripOf(x)) : '');   // nur nennen, wenn es nicht der Standard ist
const enX = en => ({ id: en.exId, name: en.name, type: en.type === 'kt' ? 'kg' : en.type, gear: en.g, grip: en.gr });
const musX = en => enX(en);
const enName = en => en.name + gripTail(enX(en));
function moveGrip(lib, id) { let k = id, n = 0; while (k && n++ < 7) { if (LIB_MOVE[k] && LIB_MOVE[k][2]) return LIB_MOVE[k][2]; k = lib[k] && lib[k].into; } return ''; }
const GRIP_SRC = { 'bankdruecken|eng': 'enges-bankdruecken', 'latzug|ruder': 'latzug-eng', 'latzug|eng': 'latzug-eng', 'klimmzuege|unter': 'klimmzuege-eng', 'liegestuetze|eng': 'diamant-liegestuetze', 'trizeps-seil|stange': 'trizeps-stange' };
const GRIP_MUS = (() => {
  const m = (p, s) => ({ p: csvMus(p), s: csvMus(s) }), sd = id => ({ p: LIB_SEED[id].p, s: LIB_SEED[id].s });
  const eng = m('trizeps_s,trizeps_l,brust_u', 'brust_o,schulter_v'), ob = m('rhomboiden,trapez_mu', 'latissimus,schulter_h,teres,bizeps'), lat = sd('latzug-eng'), tri = sd('trizeps-stange');
  return { 'bankdruecken|eng': eng, 'brustpresse|eng': eng, 'schraegbank|eng': m('trizeps_s,trizeps_l,brust_o', 'brust_u,schulter_v'), 'kabelrudern|lat': ob, 'kabelrudern|parallel': ob, 'maschinenrudern|breit': ob,
    'latzug|ruder': lat, 'latzug|eng': lat, 'latzug|parallel': lat, 'latzug|unter': lat, 'latzug|ein': lat, 'trizeps-seil|stange': tri, 'trizeps-seil|v': tri, 'trizeps-seil|szk': tri, 'trizeps-seil|ein': tri,
    'klimmzuege|unter': sd('klimmzuege-eng'), 'liegestuetze|eng': sd('diamant-liegestuetze') };
})();
// Muskeln eines Griffs, null = wie die Übung. Wer die alte Übung selbst angepasst hatte, behält seine Muskeln.
function gripMus(id, gr) {
  const o = gr && GRIP_MUS[id + '|' + gr]; if (!o) return null;
  const src = GRIP_SRC[id + '|' + gr], L = src && _st && _st.lib && _st.lib[src], sd = src && LIB_SEED[src];
  const own = L && JSON.stringify([L.p, L.s]) !== JSON.stringify([sd.p, sd.s]);
  return own ? { p: L.p.slice(), s: L.s.slice() } : { p: o.p.slice(), s: o.s.slice() };
}
// Feste Stufe nach Plan: Stangen, Smith-Maschine, Körpergewicht mit Zusatzgewicht
const isBarbell = x => x.type === 'kg' && ['lh', 'sz', 'smith', 'pm', 'bw'].includes(gearOf(x));
/* ---------- 3.9: Scheiben, Stangen, Leergewicht, kg/lb ----------
   Gespeichert wird immer das Gesamtgewicht in kg. An Stangen und Maschinen mit Scheiben tippt man das Gewicht je Seite („2x“),
   BUILT rechnet Stange bzw. Leergewicht (Grundgewicht) dazu. Jeder Satz merkt sich sein Grundgewicht (b). Ändert sich das
   Stangen- oder Leergewicht, rechnet der Verlauf mit dem neuen Wert (w0 = gespeicherter Wert, w = angezeigter Wert).
   Ereignisse: gym (Stangen, Einheit, Einheit je Übung), plates (Scheibensatz, privat wenn nicht geteilt), empty_w (Leergewicht je Übung). */
const LB = 2.20462;
const BAR_DEFAULT = { lh: 20, sz: 10, smith: 15 };
const PLATES_ALL = { kg: [25, 20, 15, 10, 5, 2.5, 1.25, 0.5], lb: [45, 35, 25, 10, 5, 2.5] };
const PLATES_DEF = { kg: [25, 20, 10, 5, 2.5, 1.25], lb: [45, 35, 25, 10, 5, 2.5] };
const plateGear = g => ['lh', 'sz', 'smith', 'pm'].includes(g);
const isPlated = x => !!x && x.type === 'kg' && plateGear(gearOf(x));
const gymOf = p => st().gym[p] || { bars: {}, uex: {} };
const barW = (g, p = cfg.me) => { const v = gymOf(p).bars[g]; return v != null ? v : BAR_DEFAULT[g]; };
// 3.9.3: Leergewicht gehört zum Gerät, nicht zur Person. Ein Eintrag aus der Crew gilt für alle (der neueste zählt).
// Kennt es niemand, zählen alle nur die Scheiben. Smith-Maschine: ein Leergewicht für das ganze Gerät (Schlüssel „_smith“).
const usesEmpty = x => !!x && x.type === 'kg' && ['pm', 'smith'].includes(gearOf(x));
const emptyKey = x => (gearOf(x) === 'smith' ? '_smith' : x.id);
function emptyIn(s, key, me = cfg.me) {
  const mates = hasCrew() ? (CREW.members || []).filter(p => p !== me) : [];
  const own = (s.empty[me] || {})[key] || null;
  const best = [me, ...mates].map(p => { const v = (s.empty[p] || {})[key]; return v && v.kg != null ? { ...v, by: p } : null; }).filter(Boolean).sort((a, b) => b.ts.localeCompare(a.ts))[0];
  return best || (own ? { ...own, by: me } : null);
}
const emptyOf = key => emptyIn(st(), key);   // { kg: Zahl | null, by, from, ts } oder null (nie gefragt)
const baseW = (x, p = cfg.me) => { if (!isPlated(x)) return 0; const g = gearOf(x); if (!usesEmpty(x)) return barW(g, p); const e = emptyOf(emptyKey(x)); return e && e.kg != null ? e.kg : 0; };
const unitAll = () => gymOf(cfg.me).unit || 'kg';
const unitOf = x => { const e = x && gymOf(cfg.me).uex; return (e && (e[x.id] || e[GRIP_SRC[x.id + '|' + gripOf(x)]])) || unitAll(); };
const r2 = v => Math.round(v * 100) / 100;
const toU = (kg, u) => (u === 'lb' ? kg * LB : kg);
const fromU = (v, u) => (u === 'lb' ? v / LB : v);
// Anzeige in lb auf Viertel gerundet, damit 2,5-lb-Scheiben glatt aufgehen
const roundU = (v, u) => (u === 'lb' ? Math.round(v * 4) / 4 : r2(v));
const fmtU = (kg, u = unitAll()) => fmtN(roundU(toU(kg, u), u)) + ' ' + u;
// Wert im Gewichtsfeld: je Seite ohne Grundgewicht, in der Einheit der Übung
function wDisp(w, x) {
  if (w === '' || w == null) return '';
  const u = unitOf(x); let v = num(w);
  if (isPlated(x)) v = Math.max(0, (v - baseW(x)) / 2);
  return fmtIn(roundU(toU(v, u), u));
}
// Eingabe im Gewichtsfeld zurück ins Gesamtgewicht in kg
function wStore(val, x) {
  if (String(val).trim() === '') return '';
  let v = fromU(num(val), unitOf(x));
  if (isPlated(x)) v = 2 * v + baseW(x);
  return fmtIn(r2(v));
}
// kg-Angaben in Texten (Begründung, Stufen) in lb umschreiben
const uText = (t, u) => (u !== 'lb' || !t ? t : String(t).replace(/([+−-]?)(\d+(?:[.,]\d+)?) (kg|KG)/g, (m, sg, n, k) => sg + fmtN(roundU(num(n) * LB, 'lb')) + (k === 'KG' ? ' LB' : ' lb')));
// Scheiben je Seite für ein Gesamtgewicht: schwerste zuerst aus dem eigenen Scheibensatz
function platesFor(kg, x) {
  const u = unitOf(x), side = roundU(toU(Math.max(0, (num(kg) - baseW(x)) / 2), u), u), set = myPlates(u);
  let rest = side; const out = [];
  set.forEach(p => { while (rest >= p - 1e-6 && out.length < 16) { out.push(p); rest = r2(rest - p); } });
  return { side, plates: out, rest: rest > 1e-6 ? rest : 0, u };
}
// Scheibensatz: eigener, sonst der geteilte eines Crew-Mitglieds, sonst Standard
function platesInfo() {
  const s = st(), own = s.plates[cfg.me];
  if (own) return { own, from: '' };
  const mate = crewMates().map(p => ({ p, v: s.plates[p] })).filter(o => o.v && o.v.share).sort((a, b) => b.v.ts.localeCompare(a.v.ts))[0];
  return mate ? { own: mate.v, from: mate.p } : { own: null, from: '' };
}
const myPlates = u => { const o = platesInfo().own; return (o && o[u] && o[u].length ? o[u] : PLATES_DEF[u]).slice().sort((a, b) => b - a); };
// Grundgewicht ändert sich während eines Trainings: eingetippte Seiten bleiben, das Gesamtgewicht wird neu gerechnet
function rebaseDraft(fn) {
  const ds = [draft, edraft].filter(d => d && d.items), before = ds.map(d => d.items.map(it => baseW(it.ex)));
  fn();
  ds.forEach((d, k) => d.items.forEach((it, i) => { const b0 = before[k][i], b1 = baseW(it.ex); if (b0 === b1) return; it.sets.forEach(z => { if (z.w !== '' && z.w != null) z.w = fmtIn(r2(num(z.w) - b0 + b1)); }); }));
  if (draft) LS.set('draft', draft); if (edraft) LS.set('edraft', edraft);
}
function knownWeights(p, x) { return [...new Set(normalSessions(p, x.id, etype(x), xk(x)).flatMap(s => s.sets.filter(z => int(z.r) > 0).map(z => num(z.w))))].sort((a, b) => a - b); }
// Gelernte Stufe: kleinster Abstand zwischen zwei eingetragenen Gewichten (nur Maschinen und Kurzhanteln)
function learnedStep(p, x) {
  if (x.type !== 'kg' || isBarbell(x)) return 0;
  const K = knownWeights(p, x); let m = 0;
  for (let i = 1; i < K.length; i++) { const d = Math.round((K[i] - K[i - 1]) * 100) / 100; if (d >= 0.5 && (!m || d < m)) m = d; }
  return m;
}
// 3.9.6: Kalibrierung aus den letzten Trainings dieser Übung. Überschätzt: nach einer Steigerung wegen „4+“/„2–3“
// fiel ein Satz unter die Spanne. Unterschätzt: bei „1“/„Limit“ kamen beim gleichen Gewicht danach 2+ Wiederholungen dazu.
// Erst ab zwei Hinweisen in eine Richtung, höchstens eine Stufe (Zourdos et al. 2016: RIR-Schätzung wird mit Übung genauer).
function calibOf(x, hs) {
  let over = 0, under = 0;
  const L = hs.slice(-8);
  for (let k = 1; k < L.length; k++) {
    const A = L[k - 1].sets.filter(z => int(z.r) > 0), B = L[k].sets.filter(z => int(z.r) > 0);
    let o = false, u = false;   // je Trainingspaar höchstens ein Hinweis pro Richtung
    A.forEach((a, j) => {
      const b = B[j]; if (!b) return;
      const f = setFeel({ ...L[k - 1], sets: A }, j);
      if (easyFeel(f) && int(a.r) >= x.max && num(b.w) > num(a.w) + 1e-9 && int(b.r) < x.min) o = true;
      if ((f === 'passt' || f === 'limit') && Math.abs(num(b.w) - num(a.w)) < 1e-9 && int(b.r) >= int(a.r) + 2) u = true;
    });
    over += o; under += u;
  }
  return under >= 2 && under > over ? 1 : over >= 2 && over > under ? -1 : 0;
}
function progress32(x, h, n, p) {
  const bw = x.type === 'bw', hasStep = x.step > 0;
  const hs = h.filter(s => s.sets.some(z => int(z.r) > 0));
  if (!hs.length) return null;
  const L = hs[hs.length - 1], P = hs.length > 1 ? hs[hs.length - 2] : null;
  const ls = L.sets.filter(z => int(z.r) > 0), ps = P ? P.sets.filter(z => int(z.r) > 0) : [];
  const plan = isBarbell(x) ? Math.max(2.5, stepOf(x)) : stepOf(x), ls_ = learnedStep(p, x), step = Math.max(plan, ls_ || 0);
  const exact = bw || isBarbell(x), K = knownWeights(p, x), canStep = !bw || hasStep;
  // Kurzhanteln gibt es in festen Abständen: ohne bekanntes Gewicht einfach + Stufe. Nur an Maschinen fragt die App nach der Platte.
  const dumbbell = gearOf(x) === 'kh';
  const next = w => { if (exact) return { w: r2(w + plan) }; const c = K.find(k => k > w + step * 0.25 + 1e-9 && k <= w + step * 2 + 1e-9); return c !== undefined ? { w: c } : dumbbell ? { w: r2(w + plan) } : { w: null, ph: w }; };
  // 3.9.6: stille Kalibrierung je Übung. Wer seine Reserve dauerhaft über- oder unterschätzt, dessen Bewertung zählt eine Stufe tiefer oder höher.
  const ph = phaseOf(x, p), kraft = aimOf(p) === 'kraft';
  const cal = ph ? 0 : calibOf(x, hs);   // 3.10: Kalibrierung erst nach dem Einstieg
  const feel = (s, j) => { const f = setFeel(s, j) || 'passt', k = FEEL_ORDER.indexOf(f); return FEEL_ORDER[Math.max(0, Math.min(3, k + cal))]; };
  const set = (arr, j) => arr[j] || arr[arr.length - 1];
  const wOf = arr => Math.max(...arr.map(z => num(z.w)));
  const close = (w, M) => w >= M - 1e-9 || w >= M - step - 1e-9;
  const isEq = arr => { const M = wOf(arr); return arr.every(z => close(num(z.w), M)); };
  const W = wOf(ls), equal = isEq(ls);
  let uneq = 0; for (let i = hs.length - 1; i >= 0; i--) { const a = hs[i].sets.filter(z => int(z.r) > 0); if (isEq(a)) break; uneq++; }
  const individual = equal || uneq >= 3;
  const found = hs.some(s => s.sets.some((z, j) => int(z.r) > 0 && ['passt', 'limit'].includes(setFeel(s, j) || 'passt')));
  const res = [];
  for (let j = 0; j < n; j++) {
    const k = Math.min(j, ls.length - 1), s = set(ls, j), w = num(s.w), r = int(s.r), f = feel(L, k);
    const q = ps.length ? set(ps, j) : null, pf = q ? feel(P, Math.min(j, ps.length - 1)) : '';
    // 3.10 Maximalkraft: Gewicht zuerst. Alle Sätze in der Spanne mit mindestens „1“ Reserve → +1 Stufe, Wdh. bleiben.
    let go = kraft && !bw ? canStep && ls.every(z => int(z.r) >= x.min) && f !== 'limit' : canStep && r >= x.max && (easyFeel(f) || (f === 'passt' && q && int(q.r) >= x.max && pf === 'passt' && num(q.w) === w));
    let held = false;
    if (go && !individual && w >= W - 1e-9) { go = false; held = true; }
    let nx = go ? next(w) : null, two = false;
    // 3.9.6: „noch 4+“ am oberen Ende = zwei Stufen, höchstens +10 % (Helms et al. 2016, RIR-basierte Progression)
    // 3.10: im Einstieg größere Sprünge je Erfahrung, auch bei „2–3“
    let kj = 1;
    if (go && !bw && nx.w != null && (f === 'a4' || (ph && f === 'locker'))) {
      const [n4, m4, n23, m23] = ph ? ph.jumps : [2, 0.10, 1, 0.10], want = f === 'a4' ? n4 : n23, lim = w * (1 + (f === 'a4' ? m4 : m23)) + 1e-9;
      while (kj < want) { const n2 = next(nx.w); if (n2.w == null || n2.w > lim) break; nx = n2; kj++; }
      two = kj > 1;
    }
    res.push({ j, w0: w, r, go, held, two, k: kj, w: go ? nx.w : w, ph: go && nx.w == null ? nx.ph : null });
  }
  // Mindestziel: Sätze mit gleichem Gewicht zusammen, Summe + 1, gleichmäßig, Rest nach vorn
  const groups = {};
  res.forEach(z => { if (!z.go) (groups[z.w] = groups[z.w] || []).push(z); else z.t = x.min; });
  Object.values(groups).forEach(g => {
    const tot = g.reduce((a, z) => a + z.r, 0) + 1, base = Math.floor(tot / g.length), rest = tot % g.length;
    g.forEach((z, i) => { z.t = Math.min(x.max, Math.max(x.min, base + (i < rest ? 1 : 0))); });
  });
  const fmtW = v => !bw ? fmtN(v) + ' kg' : v === 0 ? 'Körpergewicht' : v > 0 ? `+${fmtN(v)} kg` : `${fmtN(-v)} kg Abzug`;
  const ups = res.filter(z => z.go && z.w != null).map(z => z.j), unk = res.filter(z => z.ph != null).map(z => z.j), helds = res.filter(z => z.held).map(z => z.j);
  const parts = [];
  const twos = ups.filter(j => res[j].two), ones = ups.filter(j => !res[j].two);
  if (ones.length) parts.push(`${!found && !ph ? 'Arbeitsgewicht finden: ' : ''}Satz ${setRange(ones)} ${ones.length === 1 ? 'war' : 'waren'} ${kraft ? 'in der Spanne' : 'am oberen Ende'}${res.filter(z => ones.includes(z.j)).every(z => easyFeel(feel(L, Math.min(z.j, ls.length - 1)))) ? ' mit Reserve' : ''}, heute eine Stufe mehr.`);
  const kTxt = k => ['', 'eine', 'zwei', 'drei', 'vier'][k] || String(k);
  if (twos.length) { const kk = Math.max(...twos.map(j => res[j].k)), a4 = twos.every(j => feel(L, Math.min(j, ls.length - 1)) === 'a4');
    parts.push(`${!found && !ones.length && !ph ? 'Arbeitsgewicht finden: ' : ''}Satz ${setRange(twos)} ${twos.length === 1 ? 'war' : 'waren'} ${kraft ? 'in der Spanne' : 'am oberen Ende'} mit noch ${a4 ? '4+' : '2–3'} Wiederholungen im Tank, heute ${kTxt(kk)} Stufen mehr.`); }
  if (unk.length) parts.push(`Satz ${setRange(unk)}: eine Platte schwerer stecken und das Gewicht eintragen, die App merkt es sich.`);
  if (helds.length) parts.push(`Satz ${setRange(helds)} ${helds.length === 1 ? 'bleibt' : 'bleiben'} bei ${fmtW(W)}, bis die anderen aufgeholt haben.`);
  if (!equal && uneq === 3 && res.some(z => z.go)) parts.push(`Die Sätze sind seit 3 Trainings unterschiedlich schwer. Ab jetzt steigt jeder Satz für sich.`);
  let kind = res.some(z => z.go) ? 'up' : 'hold';
  if (!parts.length) {
    const top = res.filter(z => z.r >= x.max && !z.go);
    if (bw && !hasStep && res.every(z => z.r >= x.max)) parts.push(`Alle Sätze am oberen Ende. Zeit für Zusatzgewicht oder eine höhere Spanne im Plan.`);
    else if (isPlateau(h, x, p)) { kind = 'plateau'; parts.push('Seit 3 Trainings kein Fortschritt. Ziel: die Mindestzahl in jedem Satz.'); }
    else if (top.length && top.some(z => feel(L, Math.min(z.j, ls.length - 1)) === 'limit')) parts.push('Am oberen Ende, aber am Limit. Gewicht halten.');
    else if (top.length) parts.push(`Am oberen Ende geschafft. Noch einmal so, dann gibt es die nächste Stufe.`);
    else parts.push(`Gleiches Gewicht. Ziel: ${res.reduce((a, z) => a + z.t, 0)} Wiederholungen insgesamt, eine mehr als zuletzt.`);
  }
  const sets = res.map(z => {
    if (z.ph != null) return { w: null, ph: z.ph, t: z.t, mk: 'up' };
    const d = r2(z.w - z.w0);
    if (d > 0) return { w: z.w, t: z.t, mk: 'up', lab: bw && z.w === 0 && z.w0 < 0 ? '↑ OHNE ABZUG' : '↑ ' + kgLabel(d) };
    return { w: z.w, t: z.t };
  });
  return { kind, hint: parts.join(' '), base: W, sets };
}
/* 3.10: Einstieg je Übung (Abschnitt 5). Gilt für neue Konten (Erfahrung gesetzt) und nach einem Zielwechsel.
   Länge: Neu dabei 2 Trainings („Technik zuerst“), sonst 3, Wiedereinstieg 4. Endet früher beim ersten „1“ oder „Limit“.
   Sprünge bei „4+“ / „2–3“: Neu 2 / 1 Stufen (max. +10 %), unter 1 Jahr 3 / 2 (+15 % / +10 %), ab 1 Jahr 4 / 2 (+20 % / +10 %).
   Die Prozentgrenzen sind Startwerte (Helms et al. 2016, RIR-basierte Progression) und werden mit der Rückrechnung geprüft. */
const phaseLen = (p = cfg.me) => { const a = aimInfo(p); return !a || (!a.exp && !a.prev) ? 0 : a.back ? 4 : a.exp === 'neu' && !a.prev ? 2 : 3; };
function phaseOf(x, p = cfg.me) {
  if (!x || isTimed(x.type) || x.type === 'ca' || x.kt) return null;
  // 3.11: nach dem ersten Training der Lücke 3 Trainings „Gewicht finden“
  const g = gapState(p);
  if (g && g.phase && g.after > 0) {
    const h = gapSess(p, x, g).slice(1).map(z => ({ ...z, sets: z.sets.filter(q => int(q.r) > 0) })).filter(z => z.sets.length);
    if (h.length >= 3 || h.some(z => z.sets.some((q, j) => ['passt', 'limit'].includes(setFeel(z, j))))) return null;
    return { k: h.length + 1, N: 3, tech: false, label: `Wiedereinstieg · Gewicht finden ${h.length + 1} von 3`, jumps: expOf(p) === 'neu' ? [2, 0.10, 1, 0.10] : expOf(p) === 'u1' ? [3, 0.15, 2, 0.10] : [4, 0.20, 2, 0.10] };
  }
  const N = phaseLen(p); if (!N) return null;
  const a = aimInfo(p), aim = aimOf(p);
  const h = normalSessions(p, x.id, etype(x), xk(x)).filter(z => z.aim === aim && !(a.since && z.ts < a.since)).map(z => ({ ...z, sets: z.sets.filter(q => int(q.r) > 0) })).filter(z => z.sets.length);
  if (h.length >= N || h.some(z => z.sets.some((q, j) => ['passt', 'limit'].includes(setFeel(z, j))))) return null;
  const k = h.length + 1, tech = a.exp === 'neu' && !a.prev;
  return { k, N, tech, label: `Einstieg · ${tech ? 'Technik zuerst' : 'Gewicht finden'} ${k} von ${N}`, jumps: tech ? [2, 0.10, 1, 0.10] : a.exp === 'u1' ? [3, 0.15, 2, 0.10] : [4, 0.20, 2, 0.10] };
}
function planFor(x, p = cfg.me) {
  x = aimEx(x, p);
  const g = gapState(p), post = g ? gapSess(p, x, g) : [];
  GAP_SKIP = !!g; const r = planCore(x, p); GAP_SKIP = false;
  if (r && g && r.kind !== 'new' && (!post.length || (!g.phase && post.length === 1))) return planFloor(x, gapApply(x, r, p, g, post));
  const ph = phaseOf(x, p);
  if (r && r.exGap && !ph) { r.phase = `${r.exGap} Wochen nicht dran · −10 %`; r.sets.forEach(z => { if (z.mk === 'down') z.mk = 'deload'; }); }   // Design TR-54: gestrichelt wie Deload
  if (r && ph) {
    r.phase = ph.label;
    if (r.kind === 'new' && ph.k === 1 && !/^Neues Ziel/.test(r.hint || '')) r.hint = ph.tech ? `Nimm ein Gewicht, das du ${x.max}-mal sauber und ohne Schwung schaffst. Unter „Ausführung & Video“ siehst du den Ablauf.` : `Starte eher leicht. Je nach Bewertung springt das Gewicht nächstes Mal um bis zu ${ph.jumps[0]} Stufen.`;
  }
  return planFloor(x, r);
}
const TOO_HEAVY = 'Zweimal unter der Spanne, leichter geht es hier nicht. Tausche gegen eine leichtere Übung.';
// 3.11.1: Vorschlag nie unter dem Gewicht der leeren Stange oder Maschine
function planFloor(x, r) {
  const b = r && x.type === 'kg' && isPlated(x) ? baseW(x) : 0; if (!(b > 0)) return r;
  let hit = false;
  r.sets.forEach(z => { if (z.w != null && z.w < b) { z.w = b; hit = true; z.mk = ''; z.lab = ''; } });
  if (r.base != null && r.base < b) r.base = b;
  if (hit) r.hint = `Leichter als ${usesEmpty(x) ? 'das Leergewicht' : 'die leere Stange'} (${fmtN(b)} kg) geht es hier nicht. Zu schwer? Tausche gegen eine leichtere Übung.`;
  return r;
}
function planCore(x, p = cfg.me) {
  const n = Math.max(1, +x.sets || 1);
  if (x.type === 'tr') return planTr(x, normalSessions(p, x.id, x.type, xk(x)).map(evalSess), n);
  if (x.type === 'time') return planTime(x, normalSessions(p, x.id, x.type, xk(x)).map(evalSess), n);
  if (x.type === 'ca') return planCa(x, normalSessions(p, x.id, 'ca', xk(x)).map(evalSess), n);
  if (x.kt) return planKt(x, p, n);
  // 3.10: nur Trainings mit dem aktuellen Ziel. Nach einem Zielwechsel rechnet das erste Training das alte Gewicht auf die neue Spanne um (Epley).
  const allS = normalSessions(p, x.id, etype(x), xk(x)).map(evalSess), aim = aimOf(p);
  const h = allS.filter(z => z.aim === aim);
  const noBody = '';
  if (!h.length && allS.length && x.type === 'kg') {
    const prev = allS[allS.length - 1], ps = prev.sets.filter(z => int(z.r) > 0 && num(z.w) > 0);
    if (ps.length) {
      const e1 = Math.max(...ps.map(z => num(z.w) * (1 + int(z.r) / 30))), w = Math.max(0, roundTo(e1 / (1 + x.max / 30) - stepOf(x) / 2, stepOf(x)));
      return { kind: 'new', hint: `Neues Ziel ${AIM_NAME[aim]}: Gewicht aus deinem letzten Training auf ${x.min}–${x.max} Wiederholungen umgerechnet.`, base: w, sets: Array.from({ length: n }, () => ({ w, mk: '', lab: '' })) };
    }
  }
  const blank = (hint, kind = 'new', base = null) => ({ kind, hint, base, sets: Array.from({ length: n }, () => ({ w: null })) });
  if (!h.length) {
    // 3.12: anderer Griff oder Supersatz ist ein eigener Verlauf: nichts umrechnen, nur das letzte Gewicht zur Orientierung nennen
    const o1 = x.type === 'kg' || x.type === 'bw' ? normalSessions(p, x.id, x.type).filter(z => (x.type !== 'kg' || (z.g || '') === xg(x)) && z.sets.some(q => int(q.r) > 0)).pop() : null;
    if (o1) {
      const os = o1.sets.filter(q => int(q.r) > 0), best = os.slice().sort((a, b) => num(b.w) - num(a.w) || int(b.r) - int(a.r))[0], was = x.type === 'bw' ? `${num(best.w) ? fmtSigned(num(best.w)) + ' × ' : ''}${int(best.r)} Wdh.` : `${fmtN(num(best.w))} kg × ${int(best.r)}`;
      const find = x.type === 'bw' ? `Ziel heute ${x.min}–${x.max} Wiederholungen.` : `Finde ein Gewicht für ${x.min}–${x.max} saubere Wiederholungen.`, same = (o1.gr || '') === gripOf(x);
      if (same && x.ss && !o1.ss) return blank(`Erstes Mal im Supersatz: Ohne Supersatz waren es zuletzt ${was}. ${find}`);
      if (same && !x.ss && o1.ss) return blank(`Erstes Mal ohne Supersatz: Im Supersatz waren es zuletzt ${was}. ${find}`);
      if (!same) return blank(`Erstes Mal mit ${gripLabel(gripOf(x))}: Mit ${gripLabel(o1.gr)} waren es zuletzt ${was}. ${find}`);
    }
    if (x.type === 'bw') return blank(`Erstes Mal: Ziel ${x.min}–${x.max} Wiederholungen pro Satz.` + noBody);
    // 3.9.3: Erstes Mal an einer neuen Geräte-Art: vorsichtig starten, Gewichte anderer Geräte sind nicht vergleichbar
    const other = x.type === 'kg' && normalSessions(p, x.id, x.type).length;
    if (other) return blank(`Erstes Mal ${gearDat(xg(x))}: Starte leichter als gewohnt und finde ein Gewicht für ${x.min}–${x.max} saubere Wiederholungen. Gewichte von anderen Geräten zählen hier nicht.`);
    return blank(`Erstes Mal: Wähle ein Gewicht für ${x.min}–${x.max} saubere Wiederholungen.`);
  }
  const last = h[h.length - 1], ls = last.sets.filter(s => int(s.r) > 0);
  if (!ls.length) return blank(noBody.trim());
  const bw = x.type === 'bw', step = stepOf(x), hasStep = x.step > 0;
  const fl = (sess, j) => setFeel({ ...sess, sets: sess.sets.filter(s => int(s.r) > 0) }, j);
  const lw = j => num((ls[j] || ls[ls.length - 1]).w);
  const reps = j => int(ls[j].r);
  const W = Math.max(...ls.map(s => num(s.w)));
  const main = ls.map((s, j) => j).filter(j => num(ls[j].w) === W);
  const back = ls.map((s, j) => j).filter(j => num(ls[j].w) < W);
  const full = ls.length >= x.sets - rmOf(last, 'zeit', 'geraet');
  const tired = rmOf(last, 'erschoepft') > 0, pain = rmOf(last, 'schmerz') > 0;
  const allTop = full && main.every(j => reps(j) >= x.max);
  const allTop2 = full && main.every(j => reps(j) >= x.max + 2);
  const allLocker = main.every(j => easyFeel(fl(last, j)));
  const limits = main.filter(j => fl(last, j) === 'limit');
  const weakBelow = sess => { const ss = sess.sets.filter(s => int(s.r) > 0); if (!ss.length) return false; const M = Math.max(...ss.map(s => num(s.w))); return ss.some(s => num(s.w) === M && int(s.r) < x.min); };
  const below = weakBelow(last), prevBelow = h.length > 1 && weakBelow(h[h.length - 2]);
  const lastMain = main[main.length - 1];
  const collapse = main.length >= 2 && reps(lastMain) < x.min && main.slice(0, -1).every(j => reps(j) >= x.min);
  const days = (Date.now() - new Date(last.ts)) / 864e5;
  const fmtW = v => !bw ? fmtN(v) + ' kg' : v === 0 ? 'Körpergewicht' : v > 0 ? `+${fmtN(v)} kg` : `${fmtN(-v)} kg Abzug`;
  const kraft = aimOf(p) === 'kraft';
  const down = v => (bw ? (hasStep ? roundTo(v - step, step) : v) : lighter(x, v));
  const total = bw ? 0 : W;
  const inc = hasStep ? Math.max(step, roundTo(Math.abs(total) * 0.025, step)) : 0;
  const tw = Array.from({ length: n }, (v, j) => lw(j));
  let kind = 'hold', hint = '', backoffSet = -1, tenPct = false, exGap = 0;
  const lessMore = d => (W > 0 ? `${fmtN(d)} kg weniger Zusatz` : `${fmtN(d)} kg mehr Abzug`);
  if (pain) {
    hint = 'Letztes Mal Schmerzen angegeben. Gewicht halten, vorsichtig starten und im Zweifel leichter.';
  } else if (days >= PAUSE_DAYS && !GAP_SKIP && (!bw || hasStep)) {
    for (let j = 0; j < n; j++) tw[j] = down(tw[j]);
    kind = 'down'; tenPct = !bw; exGap = Math.floor(days / 7);
    hint = bw ? `Heute ${lessMore(step)}, danach normal weiter.` : 'Heute etwas leichter, danach normal weiter.';
  } else if (below && prevBelow && kraft && !bw) {
    // 3.10 Maximalkraft: zweimal unter der Spanne → −5 %
    for (let j = 0; j < n; j++) tw[j] = lighter(x, tw[j], 0.95);
    kind = 'down'; tenPct = 5;
    hint = lighter(x, W, 0.95) < W ? `Zweimal unter der Spanne. Heute ${lightTxt(x, W, 5)} und neu aufbauen.` : TOO_HEAVY;
  } else if (below && prevBelow && (!bw || hasStep)) {
    for (let j = 0; j < n; j++) tw[j] = down(tw[j]);
    kind = 'down'; tenPct = !bw;
    hint = bw ? `Zweimal unter der Spanne. Heute ${lessMore(step)}.` : down(W) < W ? `Zweimal unter der Spanne. Heute ${lightTxt(x, W)} und neu aufbauen.` : TOO_HEAVY;
  } else if (collapse && (!bw || hasStep) && down(W) !== W) {
    const others = main.slice(0, -1);
    for (let j = 0; j < n; j++) tw[j] = main.includes(j) || j >= ls.length ? W : lw(j);
    for (let j = lastMain; j < n; j++) if (j === lastMain || j >= ls.length) tw[j] = down(W);
    backoffSet = lastMain; kind = 'backoff';
    hint = `Satz ${lastMain + 1} ist letztes Mal eingebrochen. Satz ${setRange(others)} ${others.length === 1 ? 'bleibt' : 'bleiben'} bei ${fmtW(W)}, Satz ${lastMain + 1} heute ${fmtW(tw[lastMain])}.`;
  } else if (below) {
    hint = collapse ? `Satz ${lastMain + 1} ist letztes Mal eingebrochen. Weniger Wiederholungen im letzten Satz sind okay.` : 'Letztes Mal unter der Spanne. Gewicht halten.';
  } else {
    // 3.2: jeder Satz einzeln, höchstens eine Stufe, Ausgleich, Mindestziel für Wiederholungen
    const pr = progress32(x, h, n, p);
    if (pr) return pr;
  }
  const sets = tw.map((w, j) => {
    const d = Math.round((w - lw(j)) * 100) / 100;
    if (j === backoffSet || (kind === 'backoff' && j > backoffSet && j >= ls.length)) return { w, mk: 'down', lab: '↓ BACK-OFF' };
    if (kind === 'down' && tenPct) return w < lw(j) ? { w, mk: 'down', lab: lightLab(x, lw(j), w, tenPct === 5 ? 5 : 10) } : { w };
    if (d > 0) return { w, mk: 'up', lab: bw && w === 0 && lw(j) < 0 ? '↑ OHNE ABZUG' : '↑ ' + kgLabel(d) };
    if (d < 0) return { w, mk: 'down', lab: '↓ ' + kgLabel(d) };
    return { w };
  });
  return { kind, hint: (hint + noBody).trim(), base: W, sets, exGap };
}
// Zuletzt benutzte Werte für Zusatz und Abzug (für den Umschalter +/−)
function lastSides(p, x, j) {
  const h = normalSessions(p, x.id, 'bw', xk(x));
  let plus = null, minus = null;
  for (let i = h.length - 1; i >= 0 && (plus == null || minus == null); i--) {
    const ss = h[i].sets.filter(s => int(s.r) > 0), s = ss[j] || ss[ss.length - 1];
    const cand = s ? [s, ...ss] : ss;
    cand.forEach(c => { const w = num(c.w); if (w > 0 && plus == null) plus = w; if (w < 0 && minus == null) minus = -w; });
  }
  return { plus, minus };
}
function plateauCount(p) {
  return pdays(p, curPlan(p)).reduce((a, d) => a + planOf(p, curPlan(p))[d].exercises.filter(x => !isTimed(x.type) && isPlateau(normalSessions(p, x.id, etype(x), xk(x)), x, p)).length, 0);
}

/* ---------- 3.11: Wiedereinstieg aus der Trainingslücke (Konzept Schritt 4, Abschnitt 5, Manu 21.12.) ----------
   Lücke = Tage seit dem letzten Training (eingetragene Pausen zählen nicht, sie schützen nur die Flamme).
   bis 2 Wochen normal · 2–4 Wochen −10 % für 2 Trainings · 1–3 Monate −20 % · 3–6 Monate −30 % · 6–12 Monate −40 % · über 1 Jahr −50 %,
   ab 1 Monat danach 3 Trainings „Gewicht finden“. Beim Ziel Ausdauer sinkt die Zeit statt des Gewichts.
   Quellen: Mujika & Padilla 2000 (Detraining), Ogasawara et al. 2013 (Wiederaufbau nach Pause), Bosquet et al. 2013. */
const GAP_TIERS = [[365, 50], [183, 40], [92, 30], [29, 20], [14, 10]];
// Fenster je Trainingstag: 1 leichteres Training + 3 „Gewicht finden“ (2–4 Wochen: 2 Trainings)
let GAP_MEMO = null, GAP_SKIP = false;
function gapState(p = cfg.me) {
  const ws = st().workouts.filter(w => w.person === p && !w.abort).map(w => +new Date(w.ts)).sort((a, b) => a - b), now = Date.now();
  const key = p + '|' + ws.length + '|' + (ws[ws.length - 1] || 0) + '|' + todayStr();
  if (GAP_MEMO && GAP_MEMO.key === key) return GAP_MEMO.v;
  let v = null;
  const t = todayStr(), past = ws.filter(ts => dateKey(new Date(ts).toISOString()) < t), todayN = ws.length - past.length;
  const mk = (days, after, since) => { const tier = GAP_TIERS.find(z => days >= z[0]); if (!tier) return null; const phase = tier[1] >= 20, nd = Math.max(1, pdays(p, curPlan(p)).length), N = nd * (phase ? 4 : 2); return after < N ? { days, pct: tier[1], phase, N, after, since, label: gapLabel(days) } : null; };
  if (past.length && !todayN) v = mk(Math.floor((now - past[past.length - 1]) / 864e5), 0, now);
  if (!v) for (let k = ws.length - 1; k >= Math.max(1, ws.length - 4); k--) {
    const d = Math.floor((ws[k] - ws[k - 1]) / 864e5);
    if (d >= 14) { v = mk(d, ws.length - k, ws[k]); break; }
  }
  GAP_MEMO = { key, v };
  return v;
}
const gapLabel = d => (d >= 365 ? 'Über ein Jahr' : d >= 60 ? `${Math.round(d / 30)} Monate` : `${Math.round(d / 7)} Wochen`);
// Trainings einer Übung seit dem Ende der Lücke (erstes Training danach)
const gapSess = (p, x, g) => normalSessions(p, x.id, etype(x), xk(x)).filter(z => g.after > 0 && +new Date(z.ts) >= g.since);
// Wirkt auf den Vorschlag einer Übung: ihr erstes Training nach der Lücke −x % vom letzten Stand davor, bei 2–4 Wochen das zweite noch einmal gleich
function gapApply(x, r, p, g, post) {
  const f = 1 - g.pct / 100, timeCut = x.kt || x.type === 'ca' || x.type === 'time' || x.type === 'tr';
  if (!post.length) {
    const pre = normalSessions(p, x.id, etype(x), xk(x)).filter(z => !(g.after > 0 && +new Date(z.ts) >= g.since)).pop();
    const ls = pre ? pre.sets.filter(z => int(z.r) > 0) : [];
    r.phase = `Wiedereinstieg · −${g.pct} %`; r.kind = 'gap';
    if (timeCut) {
      const last = pre ? (int(pre.tt) || Math.max(0, ...ls.map(z => int(x.type === 'tr' ? z.t : z.r)))) : 0;
      const t = Math.max(x.type === 'ca' ? 5 : 10, Math.round((last || r.tt || x.min) * f));
      r.tt = t; r.sets.forEach((z, j) => { if (x.type === 'ca') z.r = t; if (x.type === 'tr') z.w = t; if (x.kt && ls.length) z.w = num((ls[j] || ls[ls.length - 1]).w); z.mk = ''; z.lab = ''; });
      r.hint = `${g.label} Pause. Heute ${t} ${x.type === 'ca' ? 'Min.' : 's'}${g.phase ? ', danach steigt es wieder' : ', danach normal weiter'}.`;
    } else {
      r.sets.forEach((z, j) => {
        const q = ls[j] || ls[ls.length - 1]; z.t = x.min; z.ph = null;
        if (!q) return;
        if (x.type === 'kg' && num(q.w) > 0) { z.w = roundTo(num(q.w) * f, stepOf(x)); z.mk = 'deload'; z.lab = `↓ −${g.pct} %`; }
        else { z.w = num(q.w); z.mk = ''; z.lab = ''; }
      });
      if (r.base) r.base = roundTo(r.base * f, stepOf(x));
      r.hint = `${g.label} Pause. Wiederholungen heute unten in der Spanne${g.phase ? ', danach Arbeitsgewicht finden' : ''}.`;
    }
  } else if (!g.phase && post.length === 1 && !timeCut && x.type === 'kg') {
    const ls = post[0].sets.filter(z => int(z.r) > 0);
    r.sets.forEach((z, j) => { const q = ls[j] || ls[ls.length - 1]; if (q) { z.w = num(q.w); z.mk = ''; z.lab = ''; z.ph = null; } });
    r.kind = 'hold'; r.phase = 'Wiedereinstieg · 2 von 2'; r.hint = 'Heute noch einmal das Gewicht vom letzten Training, danach normal weiter.';
  }
  return r;
}

/* ---------- Deload (für jede Person getrennt) ---------- */
function deloadState(p) {
  const ws = st().workouts.filter(w => w.person === p);
  // 3.11: der Wiedereinstieg kommt jetzt aus der Trainingslücke (gapState) und ersetzt den „Sanften Wiedereinstieg“ nach eingetragenen Pausen
  if (gapState(p)) return { active: false, weeks: 0 };
  let marked = 0, cycleEnd = -1;
  ws.forEach((w, i) => { if (w.data.deload || w.data.deloadSkipped) { marked++; if (marked >= 3) { marked = 0; cycleEnd = i; } } });
  if (marked > 0) return { active: true, part: marked + 1, reason: 'Deload-Woche läuft' };
  const weeks = new Set(ws.slice(cycleEnd + 1).map(w => weekKey(w.ts))).size;
  const plat = plateauCount(p);
  if (weeks >= DELOAD_WEEKS) return { active: true, part: 1, reason: `${weeks} Trainingswochen seit dem letzten Deload` };
  if (weeks >= DELOAD_WEEKS_PLATEAU && plat >= 2) return { active: true, part: 1, reason: `Kein Fortschritt bei ${plat} Übungen` };
  return { active: false, weeks };
}
const deloadW = W => (W > 0 ? W * 0.9 : W < 0 ? W * 1.1 : 0);

/* ---------- Plan-Abgleich ---------- */
const SHARED_FIELDS = ['name', 'type', 'sets', 'min', 'max', 'warmup', 'grip'];
const gearLabel = g => (GEAR.find(z => z[0] === g) || [0, 'ohne Angabe'])[1];
const GEAR_SHORT = { smith: 'Smith' };
/* ---------- 3.12: Dropdowns für Gerät und Griff ----------
   Formular und Verlauf: Feld (ddFeld) öffnet eine Liste als Fenster (ddSheet) mit Einheiten je Zeile.
   Training und „Griff korrigieren“: die Liste klappt direkt unter dem Feld auf (ddOpen). */
const unitsTxt = n => (n ? `${n} ${n === 1 ? 'Einheit' : 'Einheiten'}` : 'Noch nicht trainiert');
const ddBtn = (o, attrs, off) => `<button type="button" class="ddb" ${attrs} ${off ? 'disabled' : 'aria-haspopup="listbox"'}>${o[1]}<span class="ddn">${esc(o[0])}</span>${off ? ICON_LOCK14 : ICON.down}</button>`;
const ddFeld = (l, o, attrs, me) => `<div class="ddfield"><span class="lh"><b>${l}</b>${me == null ? '' : `<i>${me ? ICON_LOCK14 + 'Ich' : ICON_CREW14 + 'Crew'}</i>`}</span>${ddBtn(o, attrs)}</div>`;
const gearO = g => [GEAR_CHIP[g] || 'Gerät wählen', GEAR_SVG[g] || ''];
const histN = (p, id, type, f) => (st().hist[p][id] || []).filter(h => (type !== 'kg' || h.type === 'kg' || h.type === 'kt') && f(h)).length;
let DDS = null;   // offene Liste als Fenster: { eyebrow, title, tk, rows: [{ k, o, sub, pen }], on, who, pick }
function ddSheet(o) {
  DDS = o; let el = $('#dds');
  if (!el) { el = document.createElement('div'); el.id = 'dds'; el.className = 'backdrop dds'; el.dataset.act = 'dds-bg'; $('#modal').append(el); }
  el.innerHTML = `<div class="sheet tone-${o.tk || 'y'}" role="dialog" aria-modal="true" aria-label="${esc(o.title)}"><div class="rowbetween"><span class="eyebrow">${esc(o.eyebrow)}</span><button type="button" class="iconbtn" data-act="dds-x" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button></div>
    <h2>${esc(o.title)}</h2>${o.who ? swPair('gwho2', o.who, ['crew', ICON_CREW14, 'Für die Crew'], ['me', ICON_LOCK14, 'Nur für mich'], 'Für die Crew oder nur für mich') : ''}
    <div class="gearlist" role="listbox">${o.rows.map(z => `<div class="gearopt glass${z.k === o.on ? ' on' : ''}" role="option" tabindex="0" aria-selected="${z.k === o.on}" data-act="dds-pick" data-v="${z.k}"><span class="gi">${z.o[1]}</span><span><b>${esc(z.o[0])}</b><span class="small muted" ${z.pen ? `id="gw-${z.k}"` : ''}>${esc(z.sub)}</span></span>${z.pen ? `<button type="button" class="gpen" data-act="gear-pen" data-v="${z.k}" aria-label="${esc(z.o[0])}: Gewicht bearbeiten" aria-expanded="false">${ICON.pen12}</button>` : ''}${z.k === o.on ? `<span class="ck">${ICON.check}</span>` : ''}</div>${z.pen ? `<div id="gp-${z.k}" hidden></div>` : ''}`).join('')}</div></div>`;
}
function ddsClose() { const el = $('#dds'); if (el) el.remove(); DDS = null; }
// Liste direkt unter dem Feld: { sel, box, rows: [[k, [Name, Icon]]], on, pick, plan: { crew }, commit }
let DDL = null;
function ddOpen(o) { if (DDL && DDL.sel === o.sel) { ddClose(); return; } ddClose(); DDL = o; ddDraw(true); }
function ddDraw(show) {
  document.querySelectorAll('.ddl').forEach(e => e.remove()); document.querySelectorAll('.ddup').forEach(e => e.classList.remove('ddup'));
  const o = DDL, b = o && document.querySelector(o.sel); if (!b) { DDL = null; return; }
  const box = b.parentElement, card = b.closest('.ex'), P = o.plan; if (card) card.classList.add('ddup');
  box.classList.add('ddbox2'); b.setAttribute('aria-expanded', 'true');
  const el = document.createElement('div'); el.className = 'ddl';
  if (o.w) el.style.cssText = `right:0;width:${o.w}px`; else el.style.cssText = `left:${b.offsetLeft}px;width:${b.offsetWidth}px`;
  el.innerHTML = `<div role="listbox">${o.rows.map(([k, v]) => `<button type="button" role="option" aria-selected="${k === o.on}" data-act="ddl-pick" data-v="${k}">${v[1]}<span>${esc(v[0])}</span>${k === o.on ? `<i class="ck">${ICON.check}</i>` : ''}</button>`).join('')}</div>`
    + (P ? `<label class="ddsw"><span>In Plan übernehmen</span><span class="tgl tone"><input type="checkbox" role="switch" data-chg="ddl-plan" ${P.on ? 'checked' : ''}><i aria-hidden="true"></i></span></label>${P.on && P.crew ? `<div class="ddwho">${swWho2(P.who)}</div>` : ''}` : '');
  box.append(el);
  if (show) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
// „Für die Crew | Nur für mich“ unter „In Plan übernehmen“
const swWho2 = v => `<div class="seg nswitch" role="group" aria-label="Für die Crew oder nur für mich"><button type="button" data-act="ddl-who" data-v="crew" aria-pressed="${v === 'crew'}">${ICON_CREW14}Für die Crew</button><button type="button" data-act="ddl-who" data-v="me" aria-pressed="${v === 'me'}">${ICON_LOCK14}Nur für mich</button></div>`;
// Beim Schließen gilt der Schalter: an = Griff im Plan speichern
function ddClose(silent) {
  const o = DDL; DDL = null;
  document.querySelectorAll('.ddl').forEach(e => e.remove()); document.querySelectorAll('.ddup').forEach(e => e.classList.remove('ddup'));
  const b = o && document.querySelector(o.sel); if (b) b.setAttribute('aria-expanded', 'false');
  if (o && !silent && o.plan && o.plan.on && o.commit) o.commit(o.plan);
}
document.addEventListener('click', e => {
  if (!DDL) return; const l = document.querySelector('.ddl'), b = document.querySelector(DDL.sel);
  if ((l && l.contains(e.target)) || (b && b.contains(e.target))) return;
  e.preventDefault(); e.stopPropagation(); inEd(() => ddClose());
}, true);
const inEd = fn => (view === 'bearbeiten' && edraft ? withEd(fn) : fn());
const gripRows = (x, g) => gripsOf(x, g).map(k => [k, GRIPS[k]]);
// Muskeln einer Bibliotheksübung mit Griff
const musFor = (L, gr) => gripMus(L.id, gr) || { p: L.p, s: L.s };
const libX = (L, g, gr) => ({ id: L.id, tpl: L.tpl, type: L.type, gear: g || '', ...(gr ? { grip: gr } : {}) });
// Gerät und Griff im Formular: FG = { L, tk, crew, who ('crew'|'me'), noWho, view }
let FG = null;
function ggFields(L, g, gr, o) {
  const gs = L.type === 'kg' ? gearsOf(L) : []; if (gs.length === 1) g = gs[0];
  gr = gripFix(libX(L, g), gr, g); FG = { ...o, L };
  const two = gs.length > 1, rs = gripsOf(libX(L, g), g), c = o.crew;
  const f = (two ? ddFeld('Gerät', gearO(g), 'data-act="fg-gear"', c ? true : null) : '') + (rs.length ? ddFeld('Griff', GRIPS[gr], 'data-act="fg-grip"', c ? o.who === 'me' : null) : '');
  return `<div id="f-gg" class="persbox${f ? '' : ' none'}"><input type="hidden" id="f-gear" name="gear" value="${esc(g)}"><input type="hidden" id="f-grip" name="grip" value="${esc(gr)}"><input type="hidden" id="f-gwho" name="gwho" value="${o.who || 'crew'}">${two && rs.length ? `<div class="dd2">${f}</div>` : f}</div>`;
}
function fgSet(c) {
  const el = $('#f-gg'); if (!el || !FG) return;
  const g = c.g != null ? c.g : $('#f-gear').value, gr = c.gr != null ? c.gr : $('#f-grip').value;
  el.outerHTML = ggFields(FG.L, g, gr, { ...FG, who: c.who || FG.who });
  const m = $('#pf-mus'); if (m) m.innerHTML = musPreview(musFor(FG.L, $('#f-grip').value), FG.tk);
}
// Gerät klein beim Namen, wenn es nur eins gibt (sonst steht es im Feld)
const typeTag = L => { const gs = L.type === 'kg' ? gearsOf(L) : []; return gs.length === 1 ? GEAR_CHIP[gs[0]] : TYPE_LABEL[L.type]; };
// Übungen, die an diesem Tag mit allen ihren Griffen stehen (dann nicht mehr wählbar)
function fullIds(list) {
  const by = {}; list.forEach(x => { (by[x.id] = by[x.id] || []).push(x); });
  return new Set(Object.keys(by).filter(id => new Set(by[id].map(gripOf)).size >= Math.max(1, gripsOf(by[id][0]).length)));
}
// „Enges Bankdrücken“, „Latzug Untergriff“ …: gesuchter Griff, sonst der erste, der an diesem Tag noch frei ist
const GRIP_ALIAS = [['eng', /\b(eng|enge|enges|close|diamant)/], ['breit', /\b(breit|wide)/], ['unter', /\b(unter|chin)/], ['parh', /\b(parallel|neutral)/], ['parallel', /\b(parallel|neutral)/], ['seil', /\b(seil|rope)/], ['szk', /\bsz/], ['stange', /\bstange/], ['v', /\bv griff/], ['ein', /\b(einarm|einhand)/], ['kreuz', /\bkreuzgriff/]];
function pickGrip(L, list, q) {
  const x = libX(L, L.type === 'kg' ? myGear(libX(L)) : ''), l = gripsOf(x), s = searchNorm(q); if (!l.length) return '';
  const a = s && GRIP_ALIAS.find(([k, re]) => re.test(s) && (l.includes(k) || (gripId(x) === 'latzug' && l.includes(GRIP_SAME[k])))); if (a) return gripFix(x, a[0]);
  const used = new Set((list || []).filter(y => y.id === L.id).map(y => gripCanon(y, gripOf(y)))); return l.find(k => !used.has(gripCanon(x, k))) || l[0];
}
function fieldChanges(a, b, sharedOnly) {
  const c = [];
  if (a.name !== b.name) c.push('Name');
  if (a.type !== b.type) c.push(`Art ${TYPE_LABEL[a.type]} → ${TYPE_LABEL[b.type]}`);
  if (a.sets !== b.sets) c.push(`Sätze ${a.sets} → ${b.sets}`);
  if (a.min !== b.min || a.max !== b.max) c.push(`${isTimed(b.type) ? 'Sek.' : 'Wdh.'} ${a.min}–${a.max} → ${b.min}–${b.max}`);
  if (!!a.warmup !== !!b.warmup) c.push(b.warmup ? 'Aufwärmsatz an' : 'Aufwärmsatz aus');
  const ga = gripCanon(a, a.grip), gb = gripCanon(b, b.grip), gl = (x, k) => gripLabel(k || gripDef(x));
  if (ga !== gb) c.push(`Griff ${gl(a, ga)} → ${gl(b, gb)}`);
  if (sharedOnly) return c;
  if ((a.mg || '') !== (b.mg || '')) c.push(b.mg ? `Dein Griff: ${gripLabel(b.mg)}` : 'Dein Griff wie die Crew');
  if ((a.ss || '') !== (b.ss || '')) c.push(b.ss ? 'im Supersatz' : 'nicht mehr im Supersatz');
  if (!isTimed(b.type) && (a.step || 0) !== (b.step || 0)) c.push(`Steigerung ${fmtN(a.step || 0)} → ${fmtN(b.step || 0)} kg`);
  if (gearOf(a) !== gearOf(b)) c.push(`Gerät ${gearLabel(gearOf(a))} → ${gearLabel(gearOf(b))}`);
  if ((a.cue || '') !== (b.cue || '')) c.push('Ausführung');
  if ((a.video || '') !== (b.video || '')) c.push('Video');
  if ((a.image || '') !== (b.image || '')) c.push('Bild');
  if (!!a.personal !== !!b.personal) c.push(b.personal ? 'jetzt abweichend (nur ich)' : 'jetzt gemeinsam');
  return c;
}
// 3.12: dieselbe Übung darf mit anderem Griff zweimal an einem Tag stehen. Nur dann gehört der Griff zum Schlüssel.
function exKeys(a, b) {
  const dup = new Set(); [a, b].forEach(l => { const s = new Set(); l.forEach(x => { if (s.has(x.id)) dup.add(x.id); s.add(x.id); }); });
  return l => { const u = new Set(); return new Map(l.map(x => { let k = x.id; if (dup.has(x.id)) { k += '|' + gripCanon(x, x.grip); while (u.has(k)) k += '#'; } u.add(k); return [x, k]; })); };
}
function diffPlan(from, to, sharedOnly) {
  const out = [];
  if ((from.title || '') !== (to.title || '')) out.push({ k: 'title', a: from.title, b: to.title });
  if ((from.short || '') !== (to.short || '')) out.push({ k: 'short', a: from.short, b: to.short });
  const key = exKeys(from.exercises, to.exercises), fk = key(from.exercises), tk = key(to.exercises), fromId = new Map(from.exercises.map(x => [x.id, x])), toId = new Set(to.exercises.map(x => x.id));
  const fm = new Map([...fk].map(([x, k]) => [k, x])), tm = new Map([...tk].map(([x, k]) => [k, x])), dn = (x, k) => (k === x.id ? x.name : exName({ ...x, mg: '' }));
  to.exercises.forEach(x => {
    const k = tk.get(x);
    if (!fm.has(k)) {
      if (x.replaces && fromId.has(x.replaces) && !toId.has(x.replaces)) out.push({ k: 'replace', a: fromId.get(x.replaces).name, b: dn(x, k) });
      else out.push({ k: 'add', b: dn(x, k) });
    } else {
      const ch = fieldChanges(fm.get(k), x, sharedOnly);
      if (ch.length) out.push({ k: 'edit', b: dn(x, k), ch });
    }
  });
  from.exercises.forEach(x => { const k = fk.get(x); if (!tm.has(k) && !to.exercises.some(y => y.replaces === x.id && !toId.has(x.id) && !fm.has(tk.get(y)))) out.push({ k: 'remove', a: dn(x, k) }); });
  const common = to.exercises.map(x => tk.get(x)).filter(k => fm.has(k)).join();
  const commonFrom = from.exercises.map(x => fk.get(x)).filter(k => tm.has(k)).join();
  if (common !== commonFrom) out.push({ k: 'order' });
  return out;
}
function sharedDiff(mine, theirs) {
  const key = exKeys(mine.exercises, theirs.exercises), mk = key(mine.exercises), tk = key(theirs.exercises);
  const ignore = new Set([...mk, ...tk].filter(([x]) => x.personal).map(([, k]) => k));
  const f = (p, m) => ({ title: p.title, short: p.short, exercises: p.exercises.filter(x => !ignore.has(m.get(x))) });
  return diffPlan(f(mine, mk), f(theirs, tk), true);
}
function mergePlan(mine, theirs) {
  const key = exKeys(mine.exercises, theirs.exercises), mk = key(mine.exercises), tk = key(theirs.exercises);
  const tShared = theirs.exercises.filter(x => !x.personal), rk = [];
  const tSharedIds = new Set(tShared.map(x => tk.get(x)));
  const tPersonal = new Set(theirs.exercises.filter(x => x.personal).map(x => tk.get(x)));
  const own = new Map([...mk].map(([x, k]) => [k, x]));
  const result = tShared.map(x => {
    const k = tk.get(x), m = own.get(k); rk.push(k);
    if (!m) { const n = clone(x); delete n.replaces; delete n.mg; delete n.ss; return n; }
    const n = clone(m); SHARED_FIELDS.forEach(f => { n[f] = x[f]; }); n.personal = false; delete n.replaces;
    if (!n.grip) delete n.grip; if (gripCanon(m, m.grip) !== gripCanon(x, x.grip)) delete n.mg;   // neuer Griff der Crew: meine Abweichung gilt nicht mehr
    if (isTimed(n.type)) n.step = 0;
    return n;
  });
  mine.exercises.forEach((x, i) => {
    const k = mk.get(x);
    if (tSharedIds.has(k) || !(x.personal || tPersonal.has(k))) return;
    let pos = 0;
    for (let j = i - 1; j >= 0; j--) { const idx = rk.indexOf(mk.get(mine.exercises[j])); if (idx >= 0) { pos = idx + 1; break; } }
    result.splice(pos, 0, clone(x)); rk.splice(pos, 0, k);
  });
  return { title: theirs.title, short: theirs.short, exercises: result };
}
const DIFF_SIGN = { add: '+', remove: '−', replace: '⇄', edit: '~', order: '↕', title: '~', short: '~', addday: '+', delday: '−' };
function diffText(d) {
  switch (d.k) {
    case 'add': return `Neu: ${d.b}`;
    case 'remove': return `Entfernt: ${d.a}`;
    case 'replace': return `${d.a} ersetzt durch ${d.b}`;
    case 'edit': return `${d.b}: ${(d.ch || []).join(', ')}`;
    case 'order': return 'Reihenfolge geändert';
    case 'title': return `Name des Tages: ${d.a} → ${d.b}`;
    case 'short': return `Kürzel: ${d.a} → ${d.b}`;
    case 'addday': return `Neuer Trainingstag: ${d.b}${d.t ? ' · ' + d.t : ''}`;
    case 'delday': return `Trainingstag gelöscht: ${d.a}`;
  }
  return '';
}
const diffList = list => `<ul class="diff">${list.map(d => `<li><span class="s">${DIFF_SIGN[d.k] || '~'}</span><span>${esc(diffText(d))}</span></li>`).join('')}</ul>`;

function bellItems() {
  const s = st(), me = cfg.me, out = [];
  // Planänderungen kommen nur aus der eigenen Crew, je Mitglied und Tag die letzte gemeinsame Änderung
  crewMates().forEach(other => DAYS.forEach(d => {
    const pc = s.lastShared[other + '|' + d];
    if (!pc) return;
    const mine = s.plans[me][d], theirs = s.plans[other][d];
    if (!mine && !theirs) return;
    const diff = !theirs ? [{ k: 'delday', a: mine.short }] : !mine ? [{ k: 'addday', b: theirs.short, t: theirs.title }] : sharedDiff(mine, theirs);
    if (!diff.length) return;
    const dec = s.decisions[me + '|' + pc.id];
    const myK = s.lastAction[me + '|' + d] ?? -1;
    const status = !dec && pc.k > myK ? 'open' : dec && dec.decision === 'dismissed' ? 'dismissed' : 'diverged';
    out.push({ day: d, pc, diff, status });
  }));
  return out;
}
const openCount = () => (cfg.me && cfg.me.length > 20 ? bellItems().filter(x => x.status === 'open').length + notices().length : 0);
/* ---------- Hinweise in der Glocke (nur für dich) ----------
   Regeneration: mindestens REGEN_H Stunden zwischen zwei gleichen Trainingstagen; dreimal unterschritten in 4 Wochen = Hinweis.
   Sätze: dreimal in Folge mehr bzw. weniger Sätze als im Plan = Vorschlag, den Plan anzupassen. */
function regenGaps(p) {
  const ws = st().workouts.filter(w => w.person === p).sort((a, b) => a.ts.localeCompare(b.ts)), out = [];
  ws.forEach((w, k) => {
    const prev = ws.slice(0, k).reverse().find(x => x.data.day === w.data.day);
    if (!prev) return;
    const h = (new Date(w.data.start || w.ts) - new Date(prev.ts)) / 36e5;
    if (h < REGEN_H) out.push({ w, h });
  });
  return out;
}
function notices() {
  if (!cfg.me) return [];
  const me = cfg.me, s = st(), ack = LS.get('notice.ack', {}), out = [];
  const since = Math.max(Date.now() - 28 * 864e5, +LS.get('regen.ack', 0));
  const gaps = regenGaps(me).filter(g => new Date(g.w.ts) > since);
  if (gaps.length >= 3) out.push({ id: 'regen', kind: 'regen', ts: gaps[gaps.length - 1].w.ts, title: 'Mehr auf Regeneration achten',
    text: `Du hast in den letzten 4 Wochen ${gaps.length}-mal weniger als ${REGEN_H} h Pause zwischen zwei gleichen Trainings gemacht. Muskeln wachsen in der Pause. Plane mehr Regeneration ein, z. B. mit der Rotation ${pdays(me, curPlan()).map(d => dl(d, me, curPlan())).join(' → ')}.` });
  pdays(me, curPlan()).forEach(d => planOf(me, curPlan())[d].exercises.forEach(x => {
    const h = normalSessions(me, x.id, etype(x), xk(x)).slice(-3);
    if (h.length < 3) return;
    const cnt = sess => sess.sets.filter(st_ => int(st_.r) > 0 && st_.a !== 'r').length;
    const more = h.every(sess => cnt(sess) > x.sets), less = h.every(sess => rmOf(sess, 'zeit', 'erschoepft') > 0 && cnt(sess) < x.sets);
    if (!more && !less) return;
    const id = `sets-${x.id}-${h[2].wid}`;
    if (ack[id]) return;
    out.push({ id, kind: 'sets', ts: h[2].ts, day: d, title: `${x.name}: ${more ? 'öfter ein Satz mehr' : 'öfter ein Satz weniger'}`,
      text: more ? `Du hast die letzten 3 Male mehr als ${x.sets} Sätze gemacht. Plan auf ${Math.min(10, x.sets + 1)} Sätze anpassen?` : `Du hast die letzten 3 Male wegen Zeit oder Erschöpfung Sätze gestrichen. Plan auf ${Math.max(1, x.sets - 1)} ${x.sets - 1 === 1 ? 'Satz' : 'Sätze'} anpassen?` });
  }));
  // 3.9.3: Plan nach der Umstellung (Manu, 15.12.2026): Scott-Curls statt Konzentrationscurls, Wadenheben an der Maschine mit Scheiben.
  // Nur für Personen, bei denen die Einzelkorrektur vom 09.12. gegriffen hat.
  { const f = plan393(); if (f && !ack['fix393']) out.push({ id: 'fix393', kind: 'fix393', ts: '2026-12-15T20:00:00.000Z', title: 'Dein Plan nach der Umstellung', text: f.text }); }
  // 3.9.3: Leergewicht hat jemand aus der Crew eingetragen oder geändert: einmal melden, korrigieren gilt wieder für alle
  emptyDevices().forEach(dv => {
    const e = emptyOf(dv.key), own = (s.empty[me] || {})[dv.key];
    if (!e || e.kg == null || e.by === me || (own && own.ts >= e.ts)) return;
    const id = `empty-${dv.key}-${e.by}-${e.ts}`;
    if (ack[id]) return;
    out.push({ id, kind: 'empty', ts: e.ts, p: e.by, kg: e.kg, exId: dv.key, name: dv.name, title: `Leergewicht für ${dv.name}`, text: '' });
  });
  s.wedits.forEach(e => {
    const id = 'edit-' + e.id;
    if (e.data.as !== me || ack[id] || Date.now() - new Date(e.ts) > 14 * 864e5) return;
    const w = wById(e.data.ref); if (!w) return;
    out.push({ id, kind: 'edit', ts: e.ts, wid: w.id, title: `${pname(e.person)} hat dein Training angepasst`,
      text: `${dl(w.data.day)} vom ${fmtDate(w.ts)}: ${e.data.chg.length ? e.data.chg.join(' · ') : 'Werte korrigiert'}.` });
  });
  return out;
}
function plan393() {
  const me = cfg.me, s = st();
  // 3.9.4: Wadenheben unabhängig vom Curls-Eintrag vom 09.12. prüfen (vorher fehlte sonst der ganze Hinweis)
  // Nur für die Crew, die am 09.12. trainiert hat (Manu und Robin), egal unter welcher Übung die Curls eingetragen sind
  const curlsFixed = s.workouts.some(w => w.person === me && dateKey(w.ts) === HIST_FIX[0].date);
  const ks = ['crew', 'mine'].filter(k => k === 'crew' || s.mine[me]);
  const has = id => ks.some(k => pdays(me, k).some(d => planOf(me, k)[d].exercises.some(x => x.id === id || fixFrom({ from: id }, x.id) || (id === 'konzentrationscurls' && /konzentrationscurls/i.test(x.name || '')))));
  const curls = curlsFixed && has('konzentrationscurls'), waden = s.workouts.some(w => w.person === me && dateKey(w.ts) < '2026-12-16' && w.data.entries.some(en => en.exId === 'wadenheben')) && has('wadenheben') && myGear({ id: 'wadenheben', type: 'kg' }) !== 'pm';
  if (!curls && !waden) return null;
  return { curls, waden, ks, text: [curls ? 'Scott-Curls mit Kurzhantel statt Konzentrationscurls fest in den Plan.' : '', waden ? 'Wadenheben stehend an der Maschine mit Scheiben. Dein bisheriger Verlauf zieht mit um, das Leergewicht fragt BUILT im nächsten Training ab.' : ''].filter(Boolean).join(' ') };
}
function applyPlan393() {
  const f = plan393(); if (!f) return;
  const me = cfg.me;
  if (f.curls) f.ks.forEach(k => pdays(me, k).forEach(d => {
    const cur = planOf(me, k)[d]; const j = cur.exercises.findIndex(x => fixFrom(HIST_FIX[0], x.id) || /konzentrationscurls/i.test(x.name || '')); if (j < 0) return;
    const w = clone(cur), old = w.exercises[j], L = libGet('scott-curls');
    w.exercises.splice(j, 1, { ...old, id: 'scott-curls', name: L.name, cue: L.cue, video: L.video, muscles: { p: L.p.slice(), s: L.s.slice() }, gear: 'kh', replaces: old.id });
    const changes = diffPlan(cur, w, false);
    if (k === 'mine') addEvent('plan_change', { plan: 'mine', day: d, title: w.title, short: w.short, exercises: clone(w.exercises), changes, v2: true }, `Mein Plan: ${w.short} geändert`, { private: true });
    else addEvent('plan_change', { day: d, title: w.title, short: w.short, exercises: clone(w.exercises), changes, v2: true }, `${w.short} geändert: ${changes.map(diffText).join('; ')}`);
  }));
  if (!(st().gpref[me] || {})['scott-curls']) addEvent('gear_pref', { exId: 'scott-curls', g: 'kh' }, 'Scott-Curls: Kurzhantel');
  if (f.waden) { const from = myGear({ id: 'wadenheben', type: 'kg' }); addEvent('gear_fix', { exId: 'wadenheben', from, to: 'pm' }, `Wadenheben stehend: ${gearLabel(from)} → Scheiben, Verlauf korrigiert`); }
}
function noticeCard(n) {
  if (n.kind === 'fix393') return `<section class="card notice n-fix" style="gap:10px">
    <div style="display:flex;align-items:center;gap:10px"><span class="nic" aria-hidden="true">${ICON.list}</span><div style="flex:1;display:flex;flex-direction:column"><b>${esc(n.title)}</b><span class="mono muted small">Bibliothek nach Bewegungen</span></div></div>
    <span class="small">${esc(n.text)}</span>
    <div class="btnrow"><button class="btn small primary" data-act="fix393" data-id="${esc(n.id)}">Übernehmen</button><button class="btn small ghost" data-act="notice-ok" data-id="${esc(n.id)}">Nicht jetzt</button></div>
  </section>`;
  if (n.kind === 'empty') return `<section class="card notice n-empty" style="gap:14px">
    <div style="display:flex;align-items:center;gap:10px">${avatar(n.p, 36)}<div style="flex:1;display:flex;flex-direction:column"><b>${nm(n.p)}</b><span class="mono muted small">${fmtDate(n.ts)} · ${fmtTime(n.ts)}</span></div><span class="pill open">Neu</span></div>
    <span class="chip2 tone-${DAY_TONE[exerciseDay(n.exId)] || 'y'}"><span class="ic">${ICON.gMa}</span>${esc(n.name)}</span>
    <span>${nm(n.p)} hat das Leergewicht eingetragen: <b class="mono">${fmtU(n.kg)}</b>. Es gilt für alle in deiner Crew, dein Verlauf an diesem Gerät ist schon neu gerechnet.</span>
    <div class="btnrow"><button class="btn primary" data-act="notice-ok" data-id="${esc(n.id)}">Passt</button><button class="btn" data-act="empty-fix" data-id="${esc(n.id)}" data-k="${esc(n.exId)}">Korrigieren</button></div>
  </section>`;
  return `<section class="card notice n-${n.kind}" style="gap:10px">
    <div style="display:flex;align-items:center;gap:10px"><span class="nic" aria-hidden="true">${n.kind === 'regen' ? ICON.moon : n.kind === 'edit' ? ICON.swap : ICON.list}</span><div style="flex:1;display:flex;flex-direction:column"><b>${esc(n.title)}</b><span class="mono muted small">${fmtDate(n.ts)} · nur für dich</span></div></div>
    <span class="small">${esc(n.text)}</span>
    <div class="btnrow">${n.kind === 'sets' ? `<a class="btn small primary" href="#plan">Im Plan ändern</a>` : n.kind === 'edit' ? `<a class="btn small primary" href="#training-log:${encodeURIComponent(n.wid)}">Ansehen</a>` : ''}<button class="btn small ghost" data-act="notice-ok" data-id="${esc(n.id)}">${n.kind === 'sets' ? 'Ausblenden' : 'Verstanden'}</button></div>
  </section>`;
}

/* ---------- Synchronisation mit der Google-Tabelle ---------- */
const loader = {
  el: () => $('#loader'),
  show() { const l = this.el(); l.hidden = false; l.className = 'loader busy'; this.set(0, 'Verbinde …', ''); },
  // Balkenfarbe springt mit dem Fortschritt um: Gelb, ab 34 % Magenta, ab 67 % Cyan
  set(p, text, sub) {
    p = Math.max(0, Math.min(100, Math.round(p)));
    const l = this.el(), c = p < 34 ? ['#fff200', '#fff200'] : p < 67 ? ['#ec008c', '#ff4fb5'] : ['#00aeef', '#00aeef'];
    l.style.setProperty('--ldc', c[0]); l.style.setProperty('--ldt', c[1]);
    $('#ld-bar').style.width = p + '%'; $('#ld-track').setAttribute('aria-valuenow', p);
    $('#ld-pct').textContent = p + ' %';
    if (text != null) $('#ld-text').textContent = text;
    if (sub != null) $('#ld-sub').textContent = sub;
  },
  async error(text, sub) { const l = this.el(); l.className = 'loader error'; l.style.removeProperty('--ldc'); l.style.removeProperty('--ldt'); $('#ld-text').textContent = text; $('#ld-sub').textContent = sub || ''; await sleep(2200); },
  hide() { this.el().hidden = true; }
};
const mini = {
  show() { $('#topbar').hidden = false; this.set(4); },
  set(p) { $('#topbar i').style.width = Math.max(0, Math.min(100, p)) + '%'; },
  async error() {},
  hide() { setTimeout(() => { $('#topbar').hidden = true; this.set(0); }, 300); }
};
let syncing = null, syncError = null;
/* ---------- Abgleich mit Supabase ----------
   Bis 2.2 sprach die App mit einem Google-Skript („call“ mit action). Die Vault- und Galerie-Funktionen nutzen
   diese Schnittstelle weiter; sie wird hier auf Supabase-Tabellen abgebildet. */
const sbErr = e => {
  if (!e) return { code: 'server' };
  if (navigator.onLine === false) return { code: 'offline' };
  const m = String(e.message || e.msg || '');
  if (/fetch|network|Failed to/i.test(m)) return { code: 'network' };
  if (e.code === '23505') return { code: 'duplicate', msg: m };
  if (e.status === 401 || /JWT|not authenticated/i.test(m)) return { code: 'unauthorized' };
  return { code: e.code || 'server', msg: m };
};
async function call(body) {
  const me = cfg.me, a = body.action;
  const q = async p => { const r = await p; if (r.error) throw sbErr(r.error); return r.data; };
  if (a === 'vault_list') return { ok: true, entries: (await q(sb.from('vault').select('id,created').eq('user_id', me))) || [] };
  if (a === 'vault_get') { const r = await q(sb.from('vault').select('id,body').eq('id', body.id).eq('user_id', me).maybeSingle()); if (!r) throw { code: 'not_found' }; return { ok: true, chunks: [r.body] }; }
  if (a === 'vault_put') { await q(sb.from('vault').upsert({ user_id: me, id: body.id, created: body.created, body: body.chunks.join('') }, { onConflict: 'user_id,id' })); return { ok: true }; }
  if (a === 'vault_del') { await q(sb.from('vault').delete().eq('user_id', me).eq('id', body.id)); return { ok: true }; }
  // Spots und Chat laufen ab 3.0 über eigene Tabellen (Ende-zu-Ende pro Empfänger), siehe spotSync/chatSync
  return { ok: true, spots: [], entries: [], rows: [] };
}
const SYNC_ERR = {
  unauthorized: ['Abgemeldet', 'Bitte melde dich neu an.'],
  network: ['Keine Verbindung', 'Deine Einträge bleiben gespeichert und werden beim nächsten Öffnen gesendet.'],
  offline: ['Offline', 'Deine Einträge bleiben gespeichert und werden beim nächsten Öffnen gesendet.'],
  server: ['Sync fehlgeschlagen', 'Versuch es gleich noch einmal.']
};
// Alte Einträge (vor 3.0) nennen Personen beim Namen, z. B. „as: Rob“. Auf Profil-IDs abbilden.
const legacyId = n => { if (typeof n !== 'string' || n.length > 20) return n; const p = Object.values(PROFILES).find(x => x.legacy_name === n); return p ? p.id : n; };
function addSynced(ev) {
  if (!ev || !ev.id || seenIds.has(ev.id)) { if (ev && ev.seq > lastSeq) lastSeq = ev.seq; return; }
  let data = ev.data; if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = {}; } }
  if (ev.type === 'pause' && data && 'reason' in data) { data = { ...data }; delete data.reason; }
  if (data && typeof data.as === 'string') data = { ...data, as: legacyId(data.as) };
  events.push({ seq: ev.seq, id: ev.id, ts: ev.ts, person: ev.user_id, type: ev.type, summary: ev.type === 'pause' && typeof ev.summary === 'string' ? ev.summary.replace(PZ_STRIP, '') : ev.summary, data: data || {}, private: !!ev.private, crew: ev.crew_id || null });
  seenIds.add(ev.id);
  if (ev.seq > lastSeq) lastSeq = ev.seq;
}
// Profile, Crew und Freunde laden. Liefert true, wenn sich die Personenliste geändert hat.
async function loadPeople() {
  const me = cfg.me; if (!me) return false;
  let [pr, fr, cm] = await Promise.all([
    sb.from('profiles').select('id,buddy_id,name,avatar_path,share_weight,legacy_name,week_goal,week_goal_next,week_goal_from,deleted_at,flame,flame_week,share_pause,kurz'),
    sb.from('friendships').select('a,b,status,requested_by'),
    sb.from('crew_members').select('crew_id,user_id,role,joined_at')
  ]);
  // Datenbank noch ohne Skript 11: ohne die neuen Felder laden
  if (pr.error) pr = await sb.from('profiles').select('id,buddy_id,name,avatar_path,share_weight,legacy_name,week_goal,week_goal_next,week_goal_from,deleted_at');
  if (pr.error) throw sbErr(pr.error);
  const friends = new Set((fr.data || []).filter(f => f.status === 'accepted').map(f => f.a === me ? f.b : f.a));
  const next = {};
  (pr.data || []).forEach(p => { next[p.id] = { ...p, friend: friends.has(p.id) }; });
  const before = PEOPLE.join();
  PROFILES = next; LS.set('profiles', PROFILES);
  const mem = (cm.data || []).slice().sort((x, y) => String(x.joined_at).localeCompare(String(y.joined_at)));
  if (mem.length) {
    const c = (await sb.from('crews').select('id,name,avatar_path,owner').eq('id', mem[0].crew_id).maybeSingle()).data;
    CREW = { id: mem[0].crew_id, name: c ? c.name : 'Crew', avatar_path: c ? c.avatar_path : null, owner: c ? c.owner : null, members: mem.map(m => m.user_id) };
  } else CREW = null;
  LS.set('crew', CREW);
  computePeople();
  try { await loadSocial(fr.data || []); await loadConsents(); } catch (e) { /* nicht kritisch */ }
  return before !== PEOPLE.join();
}
const evRow = e => ({ id: e.id, ts: e.ts, type: e.type, summary: e.summary || '', data: e.data || {}, private: !!e.private, crew_id: e.private ? null : (e.crew || (CREW ? CREW.id : null)) });
function sync({ overlay = false, quiet = false } = {}) {
  if (!cfg.me) return Promise.resolve({ ok: false, code: 'nocfg' });
  if (syncing) return syncing;
  const ui = overlay ? loader : mini;
  syncing = (async () => {
    await Promise.resolve();
    ui.show();
    try {
      if (navigator.onLine === false) throw { code: 'offline' };
      ui.set(4, 'Prüfe dein Konto …', '');
      const { data: ses, error: sesErr } = await sb.auth.getSession();
      if (sesErr && !/refresh|session|jwt/i.test(String(sesErr.message || '')) ) throw { code: 'network' };   // Netzfehler beim Erneuern: kein Abmelden
      if (!ses || !ses.session) throw { code: 'unauthorized' };
      if (ses.session.user && ses.session.user.email && LS.get('acct.email', '') !== ses.session.user.email) LS.set('acct.email', ses.session.user.email);
      if (await loadPeople()) invalidate();
      // senden
      const toPush = pending.filter(p => !seenIds.has(p.id));
      let rejected = 0;
      for (let i = 0; i < toPush.length; i += 20) {
        const batch = toPush.slice(i, i + 20).map(evRow);
        let r = await sb.from('events').upsert(batch, { onConflict: 'id', ignoreDuplicates: true });
        if (r.error) { // einzeln versuchen, damit ein abgelehnter Eintrag (z. B. zweites Training am Tag) die anderen nicht aufhält
          if (sbErr(r.error).code === 'network') throw { code: 'network' };
          for (const row of batch) {
            const r1 = await sb.from('events').upsert([row], { onConflict: 'id', ignoreDuplicates: true });
            if (r1.error) { const c = sbErr(r1.error).code; if (c === 'network') throw { code: 'network' }; rejected++; pending = pending.filter(p => p.id !== row.id); }
          }
        }
        ui.set(4 + 36 * Math.min(1, (i + 20) / toPush.length), toPush.length ? `Sende ${toPush.length} ${toPush.length === 1 ? 'Eintrag' : 'Einträge'} …` : null, '');
      }
      // holen
      const start = lastSeq; let guard = 0;
      while (guard++ < 200) {
        const r = await sb.from('events').select('id,seq,user_id,ts,type,summary,data,private,crew_id').gt('seq', lastSeq).order('seq', { ascending: true }).limit(500);
        if (r.error) throw sbErr(r.error);
        (r.data || []).forEach(addSynced);
        ui.set(40 + 56 * Math.min(1, guard / 4), 'Lade Verlauf …', lastSeq > start ? `${events.length} Einträge` : 'Alles aktuell');
        if ((r.data || []).length < 500) break;
      }
      // Neue Buddys oder Crew-Mitglieder: deren ältere Einträge nachladen (lagen vor meinem letzten Stand)
      const full = LS.get('people.full', []), fresh = PEOPLE.filter(p => p !== cfg.me && !full.includes(p));
      if (fresh.length && start > 0) {
        let from = 0;
        for (let g2 = 0; g2 < 100; g2++) {
          const r = await sb.from('events').select('id,seq,user_id,ts,type,summary,data,private,crew_id').in('user_id', fresh).gt('seq', from).order('seq', { ascending: true }).limit(500);
          if (r.error) throw sbErr(r.error);
          const rows = r.data || []; const keep = lastSeq; rows.forEach(addSynced); lastSeq = Math.max(keep, lastSeq);
          if (rows.length < 500) break; from = rows[rows.length - 1].seq;
        }
        events.sort((a, b) => a.seq - b.seq); invalidate();
      }
      LS.set('people.full', PEOPLE.slice());
      pending = pending.filter(p => !seenIds.has(p.id));
      saveLog();
      // Bibliothek: fester Grundbestand (owner leer) und eigene bzw. Crew-Übungen
      ui.set(97, 'Lade Bibliothek …', '');
      await libPush();
      const lr = await sb.from('library').select('id,owner,crew_id,data,deleted,updated_at');
      if (!lr.error) { libSheet = (lr.data || []).filter(x => !x.deleted).map(libDbRow); LIBQ.forEach(q => { libSheet = libSheet.filter(r => r.id !== q.id); if (!q.deleted) libSheet.push(libDbRow(q)); }); LS.set('lib.sheet', libSheet); invalidate(); }
      lastSync = new Date().toISOString(); LS.set('lastSync', lastSync); syncError = null;
      ui.set(100, 'Fertig', '');
      if (overlay) await sleep(400);
      if (rejected && !quiet) toast(rejected === 1 ? 'Ein Eintrag wurde abgelehnt.' : `${rejected} Einträge wurden abgelehnt.`);
      setTimeout(() => { flushUsage(); pushFlame(); loadAccess().then(a => { if (a && a.access === false) render(); else if (a && a.admin && !INV.list) invLoad(); }); notesSync(); vaultSync().then(() => gallerySync()); spotSync().then(() => chatSync()); }, 0);
      return { ok: true };
    } catch (err) {
      const code = (err && err.code) || 'server';
      syncError = code;
      // Sitzung ungültig: neu anmelden, ohne die Daten auf dem Handy zu verlieren (gleiches Konto macht einfach weiter)
      if (code === 'unauthorized' && cfg.me && !ONB.relogin) { ONB.relogin = true; ONB.step = 'email'; ONB.code = ''; ONB.err = ''; ONB.email = LS.get('acct.email', '') || ONB.email; setTimeout(pkConditional, 300); return { ok: false, code }; }
      const [t, s] = SYNC_ERR[code] || SYNC_ERR.server;
      if (overlay) await ui.error(t, s);
      else if (!quiet) toast(t);
      return { ok: false, code };
    } finally {
      ui.hide(); syncing = null; invalidate(); safeRender();
    }
  })();
  return syncing;
}
// Bibliothekszeile aus der Datenbank → Format, das libFromRow versteht (alte Blattspalten oder neue Schlüssel)
const LIB_COL = { 'ID': 'id', 'Name': 'name', 'Art': 'art', 'Gruppe': 'gruppe', 'Hauptmuskeln': 'haupt', 'Nebenmuskeln': 'neben', 'Sätze': 'saetze', 'Spanne von': 'von', 'Spanne bis': 'bis', 'Ausführung': 'ausfuehrung', 'Video': 'video', 'Suchbegriffe': 'suche', 'Ausgeblendet': 'ausgeblendet', 'Zusammengeführt in': 'zusammen', 'Geändert am': 'geaendert', 'Geändert von': 'vonPerson' };
function libDbRow(x) {
  const r = {}; Object.entries(x.data || {}).forEach(([k, v]) => { r[LIB_COL[k] || k] = v; });
  r.id = x.id; r.owner = x.owner || null; r.crew = x.crew_id || null;
  return r;
}

/* ---------- Bilder verkleinern ---------- */
function loadImage(file) {
  return new Promise((res, rej) => { const url = URL.createObjectURL(file); const img = new Image(); img.onload = () => { URL.revokeObjectURL(url); res(img); }; img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Bild konnte nicht gelesen werden')); }; img.src = url; });
}
async function resizeImage(file, max, square) {
  const img = await loadImage(file);
  let w = img.naturalWidth, h = img.naturalHeight, sx = 0, sy = 0, sw = w, sh = h;
  if (square) { const m = Math.min(w, h); sx = (w - m) / 2; sy = (h - m) / 2; sw = sh = m; w = h = Math.min(max, m); }
  else { const f = Math.min(1, max / Math.max(w, h)); w = Math.round(w * f); h = Math.round(h * f); }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return c;
}
const canvasBlob = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));

/* ---------- Vault: private Bilder, verschlüsselt ----------
   Schlüsselaufbau (ab 1.3):
   - Wiederherstellungsschlüssel: 160 Bit Zufall, einmal angezeigt (32 Zeichen). Nur die Person selbst kennt ihn.
   - Daraus abgeleitet: der Datenschlüssel (verschlüsselt Bilder und Notizen) und der Vault-Zugang für die Tabelle.
   - Auf dem Handy liegt der Wiederherstellungsschlüssel nur mit dem 4-stelligen Code verschlüsselt.
   - In die Tabelle gehen nur die schon verschlüsselten Einträge. Ohne den Schlüssel sind sie unlesbar. */
const b64e = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const VAULT = { picking: 0, key: null, raw: null, mode: 'unlock', pin: '', first: '', msg: '', bad: false, entries: null, urls: {}, fails: 0, until: 0, del: null, photo: null, photoUrl: null, showKey: null, wantKey: false, restore: null };
const vmeta = () => LS.get('vault.' + cfg.me, null);
const vtoken = () => LS.get('vault.tok.' + cfg.me, null);
const IDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('hb-vault', 1);
      r.onupgradeneeded = () => { const s = r.result.createObjectStore('entries', { keyPath: 'id' }); s.createIndex('person', 'person'); };
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('entries', mode); const s = t.objectStore('entries'); const out = fn(s); t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); t.onerror = () => rej(t.error); }); },
  all(person) { return this.tx('readonly', s => s.index('person').getAll(person)); },
  get(id) { return this.tx('readonly', s => s.get(id)); },
  put(rec) { return this.tx('readwrite', s => s.put(rec)); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); }
};
async function deriveKey(pin, saltB64) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64d(saltB64), iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encBytes(key, bytes) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes); return { iv: b64e(iv), ct: new Uint8Array(ct) }; }
async function decBytes(key, iv, ct) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(iv) }, key, ct)); }
const encJSON = (key, o) => encBytes(key, new TextEncoder().encode(JSON.stringify(o)));
const decJSON = async (key, iv, ct) => JSON.parse(new TextDecoder().decode(await decBytes(key, iv, ct)));

/* Wiederherstellungsschlüssel: 20 Byte, als 8 Vierergruppen ohne verwechselbare Zeichen (kein 0/O, 1/I) */
const RK_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function rkEncode(raw) {
  let bits = '', out = '';
  raw.forEach(b => { bits += b.toString(2).padStart(8, '0'); });
  for (let i = 0; i < bits.length; i += 5) out += RK_ABC[parseInt(bits.slice(i, i + 5), 2)];
  return out.match(/.{4}/g).join('-');
}
function rkDecode(text) {
  const t = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/I/g, '1');
  if (t.length !== 32 || [...t].some(c => !RK_ABC.includes(c))) return null;
  const bits = [...t].map(c => RK_ABC.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Uint8Array.from(bits.match(/.{8}/g), b => parseInt(b, 2));
}
async function rawKeys(raw) {
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const salt = new TextEncoder().encode('hantelbuch-vault-v2');
  const dk = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('daten') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const tb = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('zugang') }, base, 256));
  const gk = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('galerie') }, base, 256));
  return { dk, token: [...tb].map(b => b.toString(16).padStart(2, '0')).join(''), gk: b64e(gk) };
}
async function wrapMeta(pin, raw, saved) {
  const salt = b64e(crypto.getRandomValues(new Uint8Array(16)));
  const pk = await deriveKey(pin, salt);
  const w = await encBytes(pk, raw);
  return { v: 2, salt, wiv: w.iv, wrap: b64e(w.ct), saved: !!saved };
}
/* Öffnet den Vault mit dem Code. Liefert { dk, raw } oder null. Alte Vaults (1.2) haben noch keinen raw-Schlüssel. */
async function openMeta(pin, meta) {
  try {
    const pk = await deriveKey(pin, meta.salt);
    if (meta.v === 2) { const raw = await decBytes(pk, meta.wiv, b64d(meta.wrap)); const k = await rawKeys(raw); return { dk: k.dk, raw, token: k.token, gk: k.gk }; }
    const o = await decJSON(pk, meta.civ, b64d(meta.check));
    return o && o.v === 'hantelbuch-vault' ? { dk: pk, raw: null } : null;
  } catch (e) { return null; }
}
async function unlocked(res) {
  VAULT.key = res.dk; VAULT.raw = res.raw;
  if (res.token) LS.set('vault.tok.' + cfg.me, res.token);
  if (res.gk) LS.set('gal.key.' + cfg.me, res.gk);
  if (res.raw) { ckAfterUnlock(); pkSeal(); }
}
/* Umstellung eines alten Vaults (nur mit Code verschlüsselt) auf den Wiederherstellungsschlüssel */
async function migrateVault(pin) {
  const raw = crypto.getRandomValues(new Uint8Array(20));
  const k = await rawKeys(raw);
  await reencryptAll(VAULT.key, k.dk);
  LS.set('vault.' + cfg.me, await wrapMeta(pin, raw, false));
  await unlocked({ dk: k.dk, raw, token: k.token, gk: k.gk });
  VAULT.showKey = rkEncode(raw);
}
async function reencryptAll(oldKey, newKey) {
  for (const r of await IDB.all(cfg.me)) {
    const m = await decBytes(oldKey, r.miv, new Uint8Array(r.meta));
    const i = await decBytes(oldKey, r.iiv, new Uint8Array(r.img));
    const em = await encBytes(newKey, m), ei = await encBytes(newKey, i);
    await IDB.put({ ...r, miv: em.iv, meta: em.ct.buffer, iiv: ei.iv, img: ei.ct.buffer, up: false });
  }
}
async function loadVault() {
  const recs = await IDB.all(cfg.me);
  const list = [];
  for (const r of recs) { try { const m = await decJSON(VAULT.key, r.miv, new Uint8Array(r.meta)); list.push({ ...m, id: r.id, created: r.created }); } catch (e) { /* falscher Schlüssel: überspringen */ } }
  list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || '').localeCompare(a.created || ''));
  VAULT.entries = list;
}
function lockVault() {
  Object.values(VAULT.urls).forEach(u => URL.revokeObjectURL(u));
  Object.assign(VAULT, { key: null, raw: null, entries: null, urls: {}, pin: '', first: '', msg: '', mode: 'unlock', del: null, showKey: null, restore: null });
  if (VAULT.photoUrl) URL.revokeObjectURL(VAULT.photoUrl);
  VAULT.photo = null; VAULT.photoUrl = null;
}
async function fillVaultImages() {
  if (!VAULT.key) return;
  const imgs = document.querySelectorAll('img[data-vimg]');
  for (const el of imgs) {
    const id = el.dataset.vimg;
    if (!VAULT.urls[id]) {
      try {
        const rec = await IDB.get(id);
        const bytes = await decBytes(VAULT.key, rec.iiv, new Uint8Array(rec.img));
        VAULT.urls[id] = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      } catch (e) { continue; }
    }
    if (document.body.contains(el)) el.src = VAULT.urls[id];
  }
}
async function pinComplete() {
  const pin = VAULT.pin; VAULT.pin = '';
  const fail = msg => { VAULT.msg = msg; VAULT.bad = true; render(); setTimeout(() => { VAULT.bad = false; }, 400); };
  const meta = vmeta();
  if (VAULT.mode === 'set1' || VAULT.mode === 'new1') { VAULT.first = pin; VAULT.mode = VAULT.mode === 'set1' ? 'set2' : 'new2'; VAULT.msg = ''; render(); return; }
  if (VAULT.mode === 'set2') {
    if (pin !== VAULT.first) { VAULT.mode = 'set1'; VAULT.first = ''; return fail('Die Codes stimmen nicht überein. Bitte noch einmal.'); }
    const restoring = !!VAULT.restore;
    VAULT.msg = restoring ? 'Stelle Vault wieder her …' : 'Lege Vault an …'; render();
    if (restoring) {
      // Ersetzt einen auf diesem Handy neu angelegten Vault: dessen Einträge passen nicht zum alten Schlüssel
      for (const r of await IDB.all(cfg.me)) await IDB.del(r.id);
      LS.set('vault.tomb.' + cfg.me, []); LS.set('vault.cloud.' + cfg.me, null);
    }
    const raw = restoring ? VAULT.restore.raw : crypto.getRandomValues(new Uint8Array(20));
    const k = await rawKeys(raw);
    LS.set('vault.' + cfg.me, await wrapMeta(pin, raw, restoring));
    await unlocked({ dk: k.dk, raw, token: k.token, gk: k.gk });
    VAULT.entries = []; VAULT.mode = 'unlock'; VAULT.restore = null;
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* optional */ }
    if (restoring) {
      VAULT.msg = 'Lade Bilder aus der Sicherung …'; render();
      const r = await vaultSync({ progress: (a, b) => { VAULT.msg = `Lade Bilder aus der Sicherung … ${a} von ${b}`; if (view === 'vault' && !VAULT.entries.length) render(); } });
      VAULT.msg = ''; await loadVault();
      toast(r && r.ok ? `${VAULT.entries.length} ${VAULT.entries.length === 1 ? 'Bild' : 'Bilder'} wiederhergestellt` : 'Laden unterbrochen. Der Rest kommt beim nächsten Öffnen.');
      render();
      // Eigene Spots gleich mitholen, nicht erst beim nächsten Öffnen der App
      gallerySync().then(() => { if (['profil', 'kamera'].includes(view)) safeRender(); });
      return;
    }
    VAULT.msg = ''; VAULT.showKey = rkEncode(raw);
    render(); return;
  }
  if (VAULT.mode === 'new2') {
    if (pin !== VAULT.first) { VAULT.mode = 'new1'; VAULT.first = ''; return fail('Die Codes stimmen nicht überein. Neuen Code noch einmal eingeben.'); }
    VAULT.msg = 'Speichere neuen Code …'; render();
    if (VAULT.raw) LS.set('vault.' + cfg.me, await wrapMeta(pin, VAULT.raw, meta && meta.saved));
    lockVault(); toast('Vault-Code geändert'); navBack('einstellungen'); return;
  }
  if (Date.now() < VAULT.until) return fail(`Zu viele Versuche. Bitte ${Math.ceil((VAULT.until - Date.now()) / 1000)} Sekunden warten.`);
  VAULT.msg = 'Prüfe Code …'; render();
  const res = await openMeta(pin, meta);
  if (!res) { VAULT.fails++; if (VAULT.fails >= 5) { VAULT.until = Date.now() + 30000; VAULT.fails = 0; } return fail('Falscher Code.'); }
  VAULT.fails = 0; VAULT.msg = '';
  await unlocked(res);
  if (!res.raw) { VAULT.msg = 'Stelle den Vault auf Cloud-Sicherung um …'; render(); await migrateVault(pin); VAULT.msg = ''; }
  if (VAULT.mode === 'old') { VAULT.mode = 'new1'; render(); return; }
  if (VAULT.wantKey) { VAULT.wantKey = false; VAULT.showKey = rkEncode(VAULT.raw); }
  await loadVault(); render(); vaultSync();
}
async function saveVaultEntry(form) {
  const f = new FormData(form);
  const err = m => { const e = $('#vn-err'); e.textContent = m; e.hidden = false; };
  if (!VAULT.photo) return err('Bitte zuerst ein Foto aufnehmen oder auswählen.');
  const date = String(f.get('date') || todayStr());
  const bw = num(f.get('bw'));
  const note = String(f.get('note') || '').trim().slice(0, 2000);
  const btn = $('#vn-save'); btn.disabled = true; btn.textContent = 'Speichere …';
  try {
    const canvas = await resizeImage(VAULT.photo, 1600, false);
    const blob = await canvasBlob(canvas, 0.82);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const em = await encJSON(VAULT.key, { date, note, bw: bw >= 30 && bw <= 300 ? bw : null });
    const ei = await encBytes(VAULT.key, bytes);
    await IDB.put({ id: uid(), person: cfg.me, created: new Date().toISOString(), miv: em.iv, meta: em.ct.buffer, iiv: ei.iv, img: ei.ct.buffer, up: false });
    if (VAULT.photoUrl) URL.revokeObjectURL(VAULT.photoUrl);
    VAULT.photo = null; VAULT.photoUrl = null;
    await loadVault(); toast('Im Vault gespeichert'); navBack('vault');
    vaultSync();
  } catch (e) { btn.disabled = false; btn.textContent = 'Im Vault speichern'; err('Speichern fehlgeschlagen: ' + (e.message || e)); }
}
async function deleteVaultEntry(id) {
  const rec = await IDB.get(id);
  await IDB.del(id);
  if (rec && rec.up) { const t = LS.get('vault.tomb.' + cfg.me, []); t.push(id); LS.set('vault.tomb.' + cfg.me, t); }
  vaultSync();
}

/* ---------- Vault-Sicherung in der Tabelle ----------
   Läuft still im Hintergrund, auch wenn der Vault gesperrt ist: Hoch- und runtergeladen werden nur die bereits
   verschlüsselten Einträge. Der persönliche Vault-Zugang sorgt dafür, dass niemand sonst sie abrufen kann. */
const VCHUNK = 45000;
let vaultSyncing = null, vaultQueued = null;
const vcloud = () => LS.get('vault.cloud.' + cfg.me, null);
function vaultSync({ progress } = {}) {
  // läuft schon ein Abgleich, kommt genau ein weiterer danach (z. B. für ein gerade gelöschtes Bild)
  if (vaultSyncing) { if (!vaultQueued) vaultQueued = vaultSyncing.then(() => { vaultQueued = null; return vaultSync({ progress }); }); return vaultQueued; }
  const tok = vtoken(), meta = vmeta();
  if (!cfg.url || !cfg.key || !tok || !meta || meta.v !== 2 || navigator.onLine === false) return Promise.resolve({ ok: false });
  if (scriptVersion != null && scriptVersion < 3) return Promise.resolve({ ok: false, code: 'script' });
  const me = cfg.me;
  const req = (action, extra = {}, timeout = 120000) => call({ action, person: me, vtoken: tok, ...extra }, timeout);
  vaultSyncing = (async () => {
    let changed = false;
    try {
      let cloud = [], fresh = false;
      cloud = ((await req('vault_list', {}, 30000)).entries || []).filter(c => !/^[gk]-/.test(c.id));
      fresh = !cloud.length;   // leere Sicherung (z. B. nach der Umstellung): alles hochladen, nichts löschen
      const inCloud = new Set(cloud.map(c => c.id));
      // gelöschte Bilder auch in der Tabelle entfernen
      const tombs = LS.get('vault.tomb.' + me, []);
      for (const id of [...tombs]) {
        if (inCloud.has(id)) { await req('vault_del', { id }, 30000); inCloud.delete(id); }
        tombs.splice(tombs.indexOf(id), 1); LS.set('vault.tomb.' + me, tombs);
      }
      const local = await IDB.all(me), have = new Set(local.map(r => r.id));
      // hochladen, was neu ist; was hochgeladen war und in der Tabelle fehlt, wurde auf einem anderen Gerät gelöscht
      for (const r of local) {
        if (r.up && !inCloud.has(r.id) && !fresh) { await IDB.del(r.id); changed = true; continue; }
        if (r.up && !fresh) continue;
        const body = JSON.stringify({ id: r.id, created: r.created, miv: r.miv, meta: b64e(new Uint8Array(r.meta)), iiv: r.iiv, img: b64e(new Uint8Array(r.img)) });
        const chunks = []; for (let i = 0; i < body.length; i += VCHUNK) chunks.push(body.slice(i, i + VCHUNK));
        await req('vault_put', { id: r.id, created: r.created, chunks });
        await IDB.put({ ...r, up: true }); inCloud.add(r.id);
      }
      // fehlende Einträge aus der Tabelle laden (neues Handy oder zweites Gerät)
      const missing = cloud.filter(c => inCloud.has(c.id) && !have.has(c.id) && !tombs.includes(c.id));
      for (let i = 0; i < missing.length; i++) {
        if (progress) progress(i, missing.length);
        const g = await req('vault_get', { id: missing[i].id });
        const e = JSON.parse(g.chunks.join(''));
        if (e.id !== missing[i].id) continue;
        await IDB.put({ id: e.id, person: me, created: e.created, miv: e.miv, meta: b64d(e.meta).buffer, iiv: e.iiv, img: b64d(e.img).buffer, up: true });
        changed = true;
      }
      LS.set('vault.cloud.' + me, { at: new Date().toISOString(), n: inCloud.size, err: null });
      return { ok: true };
    } catch (e) {
      const c = (e && e.code) || 'server';
      LS.set('vault.cloud.' + me, { ...(vcloud() || {}), err: c });
      return { ok: false, code: c };
    } finally {
      vaultSyncing = null;
      if (changed && VAULT.key && cfg.me === me) { await loadVault(); if (view === 'vault') render(); }
      if (view === 'einstellungen') safeRender();
    }
  })();
  return vaultSyncing;
}
async function startRestore() {
  const err = m => { const e = $('#rk-err'); e.textContent = m; e.hidden = false; };
  const raw = rkDecode($('#rk-in').value);
  if (!raw) return err('Der Schlüssel hat 32 Zeichen (8 Gruppen à 4). Bitte prüfe deine Eingabe.');
  const btn = $('#rk-go'); btn.disabled = true; btn.textContent = 'Prüfe Schlüssel …';
  try {
    const k = await rawKeys(raw);
    const list = ((await call({ action: 'vault_list' })).entries || []).filter(c => !/^[gk]-/.test(c.id));
    if (!list.length) throw { code: 'vault_none' };
    // Schlüssel prüfen: der neueste Eintrag muss sich damit öffnen lassen
    const last = list.slice().sort((a, b) => String(b.created).localeCompare(String(a.created)))[0];
    const e = JSON.parse((await call({ action: 'vault_get', id: last.id })).chunks.join(''));
    try { await decBytes(k.dk, e.miv, b64d(e.meta)); } catch (x) { throw { code: 'vault_denied' }; }
    // Zugang erst beim Festlegen des Codes übernehmen, damit ein abgebrochener Versuch den jetzigen Vault nicht stört
    VAULT.restore = { raw, n: list.length };
    VAULT.mode = 'set1'; location.hash = '#vault';
  } catch (e) {
    btn.disabled = false; btn.textContent = 'Weiter';
    err(e.code === 'vault_denied' ? 'Dieser Schlüssel passt nicht zu deinem Vault.' : e.code === 'vault_none' ? 'Zu deinem Konto gibt es noch keine Vault-Sicherung.' : 'Keine Verbindung. Bitte später noch einmal versuchen.');
  }
}

/* ======================= Spot =======================
   Ein Bild für den anderen, 5 Sekunden sichtbar. Geteilt über das Blatt „Spots“ (verschlüsselt mit einem
   Schlüssel aus dem Sync-Schlüssel). Dort liegt ein Spot 3 Tage bzw. bis er gesehen wurde, höchstens 30 Tage.
   Die eigenen Spots bleiben in der Galerie auf dem Handy und werden über die Vault-Sicherung gesichert. */
const SPOT_LIFE = 3 * 864e5, SPOT_MAX = 30 * 864e5, SPOT_SHOW = 5000;
const SPOT_WORDS = ['DURCHGEPUMPT', 'ERLEDIGT', 'AUSGEPOWERT', 'ABGEHAKT', 'DURCHGEZOGEN', 'GESCHAFFT', 'PLATT', 'ABGERISSEN'];
const SPOT_EMOJI = ['💪', '🔥', '👏'];   // feste Auswahl beim Ansehen, jedes andere Emoji über die Tastatur
const SPOT = { inbox: [], gallery: [], urls: {}, facing: 'environment', stream: null, ed: null, view: null, galDel: null, ready: false };

const SDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('hb-spots', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('gallery', { keyPath: 'id' }); r.result.createObjectStore('inbox', { keyPath: 'id' }); };
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(store, mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction(store, mode); const out = fn(t.objectStore(store)); t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); t.onerror = () => rej(t.error); }); },
  all(store) { return this.tx(store, 'readonly', s => s.getAll()); },
  get(store, id) { return this.tx(store, 'readonly', s => s.get(id)); },
  put(store, rec) { return this.tx(store, 'readwrite', s => s.put(rec)); },
  del(store, id) { return this.tx(store, 'readwrite', s => s.delete(id)); }
};
const spotUrl = rec => SPOT.urls[rec.id] || (SPOT.urls[rec.id] = URL.createObjectURL(new Blob([rec.img], { type: 'image/jpeg' })));
const spotSeenBy = (id, p) => { const s = st().spotSeen[id]; return !!(s && s.has(p)); };
async function loadSpots() {
  try {
    const me = cfg.me;
    SPOT.gallery = (await SDB.all('gallery')).filter(g => g.person === me).sort((a, b) => a.created.localeCompare(b.created));
    SPOT.inbox = (await SDB.all('inbox')).filter(x => x.person !== me && PEOPLE.includes(x.person)).sort((a, b) => a.created.localeCompare(b.created));
  } catch (e) { SPOT.gallery = []; SPOT.inbox = []; }
  SPOT.ready = true;
}
const unseenSpots = () => SPOT.inbox.filter(x => !spotSeenBy(x.id, cfg.me) && Date.now() - new Date(x.created) < SPOT_MAX);

/* Schlüssel für geteilte Spots: aus dem Sync-Schlüssel abgeleitet, beide Handys kommen auf denselben */
let _spotKey = null, _spotKeyFor = null;
async function spotKey() {
  if (_spotKey && _spotKeyFor === cfg.key) return _spotKey;
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(cfg.key), 'HKDF', false, ['deriveKey']);
  _spotKey = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('hantelbuch-spots'), info: new TextEncoder().encode('spots') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  _spotKeyFor = cfg.key; return _spotKey;
}
const chunk = str => { const out = []; for (let i = 0; i < str.length; i += VCHUNK) out.push(str.slice(i, i + VCHUNK)); return out; };

let spotSyncing = null;
function spotSync() {
  if (spotSyncing) return spotSyncing;
  if (!cfg.me || cfg.key !== 'supabase' || navigator.onLine === false) return Promise.resolve();
  const me = cfg.me;
  /* Ab 3.0: Bild verschlüsselt im Speicher „spots/<ich>/<id>“, Angaben in der Tabelle „spots“. Ein Schlüssel pro Spot,
     verpackt für jeden Empfänger (alle Buddys und die Crew) wie beim Chat. Empfänger stehen in „spot_recipients“. */
  spotSyncing = (async () => {
    let changed = false;
    try {
      if (!(await ensureChatKey())) return;
      const lr = await sb.from('spots').select('id,owner,created_at,iv,ct,keys,file_path');
      if (lr.error) throw lr.error;
      const list = lr.data || [], inDb = new Set(list.map(x => x.id)), now = Date.now();
      const tombs = LS.get('spot.tomb.' + me, []);
      const drop = async x => { await sb.from('spots').delete().eq('id', x.id); if (x.file_path) await sb.storage.from('spots').remove([x.file_path]); inDb.delete(x.id); };
      for (const id of [...tombs]) { const x = list.find(y => y.id === id); if (x) await drop(x); tombs.splice(tombs.indexOf(id), 1); LS.set('spot.tomb.' + me, tombs); }
      // eigene, noch nicht geteilte Spots hochladen
      for (const g of await SDB.all('gallery')) {
        if (g.person !== me || g.shared || now - new Date(g.created) > SPOT_LIFE) continue;
        const to = others().filter(p => PROFILES[p] && (PROFILES[p].friend || crewMates().includes(p)));
        const rcpts = {}; for (const p of to) { const pub = await peerPub(p); if (pub) rcpts[p] = pub; }
        const mk = crypto.getRandomValues(new Uint8Array(32)), key = await crypto.subtle.importKey('raw', mk, 'AES-GCM', false, ['encrypt']);
        const img = await encBytes(key, new Uint8Array(g.img));
        const path = `${me}/${g.id}`;
        const up = await sb.storage.from('spots').upload(path, img.ct, { contentType: 'application/octet-stream', upsert: true });
        if (up.error) throw up.error;
        const meta = await encJSON(key, { meta: g.meta || {}, iiv: img.iv, created: g.created });
        const keys = { _pk: CK.pub };
        for (const [id, pub] of Object.entries({ ...rcpts, [me]: CK.pub })) { const w = await encBytes(await sharedKey(pub), mk); keys[id] = w.iv + '.' + b64e(w.ct); }
        // nur anlegen (Ändern ist nicht erlaubt); gibt es ihn schon, war ein früherer Versuch erfolgreich
        const ins = await sb.from('spots').insert({ id: g.id, created_at: g.created, expires_at: new Date(new Date(g.created).getTime() + SPOT_MAX).toISOString(), iv: meta.iv, ct: b64e(meta.ct), keys, file_path: path });
        if (ins.error && sbErr(ins.error).code !== 'duplicate') throw ins.error;
        const rr = Object.keys(rcpts).map(user_id => ({ spot_id: g.id, user_id }));
        if (rr.length) await sb.from('spot_recipients').upsert(rr, { onConflict: 'spot_id,user_id', ignoreDuplicates: true });
        await SDB.put('gallery', { ...g, shared: true, to: Object.keys(rcpts) }); inDb.add(g.id); changed = true;
      }
      // eigene aufräumen: nach 3 Tagen, wenn alle Empfänger ihn gesehen haben; sonst spätestens nach 30 Tagen
      const mineG = await SDB.all('gallery');
      for (const x of list) {
        if (x.owner !== me) continue;
        const age = now - new Date(x.created_at), g = mineG.find(y => y.id === x.id);
        // 3.11.2: fehlende Empfänger aus den verpackten Schlüsseln nachtragen
        if (g && !Array.isArray(g.to) && x.keys) { g.to = Object.keys(x.keys).filter(k => k !== '_pk' && k !== me); await SDB.put('gallery', g); changed = true; }
        const to = (g && g.to) || others();
        if ((age > SPOT_LIFE && to.every(o => spotSeenBy(x.id, o))) || age > SPOT_MAX) await drop(x);
      }
      // neue Spots der anderen laden und entschlüsseln
      const have = new Set((await SDB.all('inbox')).map(x => x.id));
      for (const x of list) {
        if (x.owner === me || !PEOPLE.includes(x.owner) || have.has(x.id) || spotSeenBy(x.id, me) || now - new Date(x.created_at) > SPOT_MAX) continue;
        try {
          const k = x.keys || {}, w = k[me]; if (!w || !k._pk) continue;
          const [wiv, wct] = w.split('.');
          const mk = await decBytes(await sharedKey(k._pk), wiv, b64d(wct));
          const key = await crypto.subtle.importKey('raw', mk, 'AES-GCM', false, ['decrypt']);
          const meta = await decJSON(key, x.iv, b64d(x.ct));
          const dl_ = await sb.storage.from('spots').download(x.file_path); if (dl_.error) continue;
          const bytes = await decBytes(key, meta.iiv, new Uint8Array(await dl_.data.arrayBuffer()));
          await SDB.put('inbox', { id: x.id, person: x.owner, created: new Date(x.created_at).toISOString(), meta: meta.meta || {}, img: bytes.buffer });
          changed = true;
        } catch (e) { /* nicht lesbar: überspringen */ }
      }
      // Verschwundene aus dem Zwischenspeicher entfernen. Gesehene bleiben bis zum Ablauf der Spot-Frist.
      for (const x of await SDB.all('inbox')) if (!inDb.has(x.id) || (spotSeenBy(x.id, me) && now - new Date(x.created) > SPOT_LIFE)) { await SDB.del('inbox', x.id); changed = true; }
    } catch (e) { /* nächster Versuch beim nächsten Sync */ }
    finally {
      spotSyncing = null;
      if (changed) { await loadSpots(); if (!SPOT.view && !SPOT.ed && ['start', 'kamera', 'profil', ''].includes(view)) safeRender(); }
    }
  })();
  return spotSyncing;
}

/* Galerie-Sicherung: über die Vault-Sicherung (eigener Zugang), verschlüsselt mit einem Schlüssel aus dem
   Wiederherstellungsschlüssel. IDs mit „g-“ gehören zur Galerie. */
let gallerySyncing = null;
async function galKey() {
  const raw = LS.get('gal.key.' + cfg.me, null); if (!raw) return null;
  return crypto.subtle.importKey('raw', b64d(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
function gallerySync() {
  if (gallerySyncing) return gallerySyncing;
  const tok = vtoken(), meta = vmeta();
  if (!cfg.url || !cfg.key || !tok || !meta || meta.v !== 2 || !LS.get('gal.key.' + cfg.me, null) || navigator.onLine === false || (scriptVersion != null && scriptVersion < 3)) return Promise.resolve();
  const me = cfg.me;
  const req = (action, extra = {}, t = 120000) => call({ action, person: me, vtoken: tok, ...extra }, t);
  gallerySyncing = (async () => {
    let changed = false;
    try {
      const key = await galKey();
      let cloud = [], fresh = false;
      cloud = ((await req('vault_list', {}, 30000)).entries || []).filter(c => c.id.startsWith('g-')); fresh = !cloud.length;
      const inCloud = new Set(cloud.map(c => c.id));
      const tombs = LS.get('gal.tomb.' + me, []);
      for (const id of [...tombs]) { if (inCloud.has('g-' + id)) { await req('vault_del', { id: 'g-' + id }, 30000); inCloud.delete('g-' + id); } tombs.splice(tombs.indexOf(id), 1); LS.set('gal.tomb.' + me, tombs); }
      const local = (await SDB.all('gallery')).filter(g => g.person === me), have = new Set(local.map(g => 'g-' + g.id));
      for (const g of local) {
        if (g.up && !inCloud.has('g-' + g.id) && !fresh) { await SDB.del('gallery', g.id); changed = true; continue; }
        if (g.up && !fresh) continue;
        const enc = await encBytes(key, new Uint8Array(g.img));
        const body = JSON.stringify({ id: g.id, created: g.created, meta: g.meta, iv: enc.iv, ct: b64e(enc.ct) });
        await req('vault_put', { id: 'g-' + g.id, created: g.created, chunks: chunk(body) });
        await SDB.put('gallery', { ...g, up: true }); inCloud.add('g-' + g.id);
      }
      for (const c of cloud) {
        if (have.has(c.id) || !inCloud.has(c.id) || tombs.includes(c.id.slice(2))) continue;
        const g = await req('vault_get', { id: c.id });
        const p = JSON.parse(g.chunks.join(''));
        const bytes = await decBytes(key, p.iv, b64d(p.ct));
        await SDB.put('gallery', { id: p.id, person: me, created: p.created, meta: p.meta || {}, img: bytes.buffer, shared: true, up: true });
        changed = true;
      }
    } catch (e) { /* später erneut */ }
    finally { gallerySyncing = null; if (changed) { await loadSpots(); if (!SPOT.view && !SPOT.ed && ['profil', 'kamera'].includes(view)) safeRender(); } }
  })();
  return gallerySyncing;
}

/* ======================= Chat =======================
   Einzelchats pro Person. Nachrichten liegen verschlüsselt im Blatt „Chat“ (Schlüssel aus dem Sync-Schlüssel, wie bei
   den Spots) und verschwinden dort nach 30 Tagen. Gesendete Spots stehen im Chat, solange sie noch sichtbar sind, sie
   werden dafür nicht extra gespeichert. Textantworten auf einen Spot sind Nachrichten mit Verweis auf den Spot. */
const CHAT_DAYS = 30, CHAT_LEN = 1000;
const CHAT = { msgs: [], hold: [], loaded: false };
const chatLS = () => 'chat.msgs.' + cfg.me;
function loadChat() {
  const raw = LS.get(chatLS(), []);
  // Nachrichten aus 2.2.1 nennen Personen beim Namen: auf Profil-IDs abbilden
  const all = (Array.isArray(raw) ? raw : []).filter(m => m && typeof m.id === 'string' && typeof m.text === 'string')
    .map(m => ({ ...m, from: legacyId(m.from), to: legacyId(m.to), ...(m.spotOwner ? { spotOwner: legacyId(m.spotOwner) } : {}) }));
  const known = m => PEOPLE.includes(m.from) && (PEOPLE.includes(m.to) || m.to === crewKey());
  CHAT.msgs = all.filter(known);
  CHAT.hold = all.filter(m => !known(m));   // Person (noch) nicht in der Liste: aufheben, nicht verwerfen
  const rd = chatReadMap(), rd2 = {}; Object.entries(rd).forEach(([k, v]) => { rd2[legacyId(k)] = v; });
  if (Object.keys(rd).some(k => legacyId(k) !== k)) LS.set('chat.read.' + cfg.me, rd2);
  pruneChat(); CHAT.loaded = true;
}
function pruneChat() { const lim = Date.now() - CHAT_DAYS * 864e5, keep = m => m.pend || new Date(m.ts).getTime() > lim; CHAT.msgs = CHAT.msgs.filter(keep); CHAT.hold = (CHAT.hold || []).filter(keep); }
function saveChat() { LS.set(chatLS(), [...CHAT.msgs, ...(CHAT.hold || [])]); }
// Chat-Partner: eine Person oder die Crew („crew:<id>“, Nachrichten an alle Mitglieder)
const chatWith = p => CHAT.msgs.filter(m => (isCrewKey(p) ? m.to === p : (m.from === p && m.to === cfg.me) || (m.from === cfg.me && m.to === p)));
const chatTargets = () => [...others(), ...(crewKey() ? [crewKey()] : [])];
const chatReadMap = () => LS.get('chat.read.' + cfg.me, {}) || {};
const chatUnread = p => { const r = chatReadMap()[p] || ''; return chatWith(p).filter(m => m.from !== cfg.me && !m.react && m.ts > r).length; };
const chatUnreadAll = () => chatTargets().reduce((a, p) => a + chatUnread(p), 0);
function chatMarkRead(p) {
  const last = chatWith(p).filter(m => m.from !== cfg.me).map(m => m.ts).sort().pop(); if (!last) return;
  const r = chatReadMap(); if (r[p] === last) return; r[p] = last; LS.set('chat.read.' + cfg.me, r);
}
const chatPeers = () => chatTargets().filter(p => chatWith(p).length).sort((a, b) => (chatWith(b).pop().ts).localeCompare(chatWith(a).pop().ts));

/* ---------- Chat-Schlüssel (ab 3.0) ----------
   Jedes Konto hat ein Schlüsselpaar (ECDH P-256). Der öffentliche Teil liegt in „keys“, der private nur auf dem Handy
   und, mit dem Vault-Schlüssel verschlüsselt, als Eintrag „k-chat“ in der Vault-Sicherung. Ein neues Handy holt ihn
   von dort, sobald der Vault geöffnet wird. Jede Nachricht hat einen eigenen Schlüssel, der für Absender und
   Empfänger einzeln verpackt wird (Schlüssel aus ECDH der beiden Paare). Der Server sieht nur verschlüsselte Daten. */
const ECDH_P = { name: 'ECDH', namedCurve: 'P-256' };
const CK = { priv: null, pub: null, state: 'none', peers: {}, shared: {} };   // state: none | ok | vault (wartet auf Vault)
const ckLS = () => 'chat.key.' + cfg.me;
async function ckImport(jwk) { return crypto.subtle.importKey('jwk', jwk, ECDH_P, false, ['deriveBits']); }
async function ckSet(o) { CK.priv = await ckImport(o.jwk); CK.pub = o.pub; CK.state = 'ok'; CK.shared = {}; }
async function ckBackup(o) {
  if (!VAULT.key || !VAULT.raw) return false;
  const enc = await encJSON(VAULT.key, o);
  const r = await sb.from('vault').upsert({ user_id: cfg.me, id: 'k-chat', created: new Date().toISOString(), body: JSON.stringify({ id: 'k-chat', pub: o.pub, iv: enc.iv, ct: b64e(enc.ct) }) }, { onConflict: 'user_id,id' });
  if (r.error) return false;
  LS.set(ckLS(), { ...o, backed: true }); return true;
}
async function ckCreate() {
  const kp = await crypto.subtle.generateKey(ECDH_P, true, ['deriveBits']);
  const o = { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64e(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))), backed: false };
  const r = await sb.from('keys').upsert({ user_id: cfg.me, device_id: 'konto', public_key: o.pub, revoked_at: null }, { onConflict: 'user_id,device_id' });
  if (r.error) throw sbErr(r.error);
  LS.set(ckLS(), o); await ckSet(o); await ckBackup(o);
}
// Holt den privaten Schlüssel aus der Vault-Sicherung (nach dem Öffnen des Vaults)
async function ckFromVault() {
  if (!VAULT.key) return false;
  const r = await sb.from('vault').select('body').eq('user_id', cfg.me).eq('id', 'k-chat').maybeSingle();
  if (r.error || !r.data) return false;
  try {
    const b = JSON.parse(r.data.body); const o = await decJSON(VAULT.key, b.iv, b64d(b.ct));
    if (!o || !o.jwk || o.pub !== CK.serverPub) return false;
    LS.set(ckLS(), { ...o, backed: true }); await ckSet(o); return true;
  } catch (e) { return false; }
}
async function ensureChatKey() {
  if (CK.state === 'ok' && CK.for === cfg.me) return true;
  CK.for = cfg.me; CK.state = 'none'; CK.peers = {}; CK.shared = {};
  const kr = await sb.from('keys').select('public_key').eq('user_id', cfg.me).eq('device_id', 'konto').is('revoked_at', null).maybeSingle();
  if (kr.error) throw sbErr(kr.error);
  CK.serverPub = kr.data ? kr.data.public_key : null;
  const local = LS.get(ckLS(), null);
  if (local && local.jwk && local.pub === CK.serverPub) { await ckSet(local); if (!local.backed) ckBackup(local); return true; }
  if (!CK.serverPub) { await ckCreate(); return true; }
  // Konto hat schon einen Schlüssel, dieses Handy noch nicht: aus dem Vault holen
  if (await ckFromVault()) return true;
  const hasBackup = await sb.from('vault').select('id').eq('user_id', cfg.me).eq('id', 'k-chat').maybeSingle();
  if (!hasBackup.error && !hasBackup.data) { await ckCreate(); return true; }   // keine Sicherung: neu anlegen (alte Nachrichten bleiben unlesbar)
  CK.state = 'vault'; return false;
}
// nach dem Öffnen des Vaults: wartenden Schlüssel holen bzw. eine fehlende Sicherung nachholen
async function ckAfterUnlock() {
  try {
    if (!cfg.me || cfg.key !== 'supabase') return;
    if (CK.state === 'vault' && CK.for === cfg.me) { if (await ckFromVault()) { chatSync(); safeRender(); } return; }
    const local = LS.get(ckLS(), null); if (local && local.jwk && !local.backed) await ckBackup(local);
  } catch (e) { /* später erneut */ }
}
async function peerPub(p) {
  if (CK.peers[p] !== undefined) return CK.peers[p];
  const r = await sb.from('keys').select('public_key').eq('user_id', p).eq('device_id', 'konto').is('revoked_at', null).maybeSingle();
  CK.peers[p] = r.error || !r.data ? null : r.data.public_key; return CK.peers[p];
}
async function sharedKey(pubB64) {
  if (CK.shared[pubB64]) return CK.shared[pubB64];
  const pub = await crypto.subtle.importKey('raw', b64d(pubB64), ECDH_P, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, CK.priv, 256);
  const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  CK.shared[pubB64] = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('built-chat-v3'), info: new TextEncoder().encode('nachricht') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return CK.shared[pubB64];
}
// verschlüsselt o für die Empfänger (Profil-ID → öffentlicher Schlüssel); der Absender ist immer dabei
async function sealMsg(o, rcpts) {
  const mk = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw', mk, 'AES-GCM', false, ['encrypt']);
  const enc = await encJSON(key, o);
  const keys = { _pk: CK.pub };
  for (const [id, pub] of Object.entries({ ...rcpts, [cfg.me]: CK.pub })) { const w = await encBytes(await sharedKey(pub), mk); keys[id] = w.iv + '.' + b64e(w.ct); }
  return { iv: enc.iv, ct: b64e(enc.ct), keys };
}
async function openMsg(row) {
  const k = row.keys || {}; const w = k[cfg.me]; if (!w || !k._pk) return null;
  const [wiv, wct] = w.split('.');
  const mk = await decBytes(await sharedKey(k._pk), wiv, b64d(wct));
  const key = await crypto.subtle.importKey('raw', mk, 'AES-GCM', false, ['decrypt']);
  return decJSON(key, row.iv, b64d(row.ct));
}
// Alte Chats aus 2.2.1: einmalig mit dem alten Sync-Schlüssel öffnen und neu verschlüsseln (nur selbst gesendete)
async function legacyChatKey(k) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(k), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('hantelbuch-chat'), info: new TextEncoder().encode('chat') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function chatMigrateLegacy() {
  const old = LS.get('legacy.cfg', null); if (!old || !old.key || LS.get('chat.legacy.' + cfg.me, false)) return;
  const r = await sb.rpc('my_legacy_messages'); if (r.error) return;
  const rows = r.data || []; if (!rows.length) { LS.set('chat.legacy.' + cfg.me, true); return; }
  const key = await legacyChatKey(old.key); const lim = Date.now() - CHAT_DAYS * 864e5; let open = 0;
  for (const x of rows) {
    const drop = () => sb.rpc('drop_legacy_message', { mid: x.id });
    if (new Date(x.ts).getTime() < lim) { await drop(); continue; }
    let o; try { const [iv, ct] = String(x.body).split('.'); o = await decJSON(key, iv, b64d(ct)); } catch (e) { await drop(); continue; }
    const pub = x.recipient ? await peerPub(x.recipient) : null;
    if (!pub) { open++; continue; }                                  // Empfänger noch nicht übernommen: später
    if (typeof o.spotOwner === 'string') o.spotOwner = legacyId(o.spotOwner);
    const s = await sealMsg(o, { [x.recipient]: pub });
    const ins = await sb.from('messages').insert({ id: x.id, recipient: x.recipient, ts: x.ts, expires_at: new Date(new Date(x.ts).getTime() + CHAT_DAYS * 864e5).toISOString(), ...s });
    if (!ins.error || sbErr(ins.error).code === 'duplicate') await drop(); else open++;
  }
  if (!open) LS.set('chat.legacy.' + cfg.me, true);
}
let chatSyncing = null;
function chatSync() {
  if (!V3_CHAT) return Promise.resolve();
  if (chatSyncing) return chatSyncing;
  if (!cfg.me || cfg.key !== 'supabase' || navigator.onLine === false) return Promise.resolve();
  if (!CHAT.loaded) loadChat();
  else if (CHAT.hold.length) { saveChat(); loadChat(); }   // inzwischen bekannte Personen übernehmen
  chatSyncing = (async () => {
    let changed = false;
    try {
      if (!(await ensureChatKey())) return;
      await chatMigrateLegacy();
      const tombs = LS.get('chat.tomb.' + cfg.me, []);
      for (const id of [...tombs]) { const r = await sb.from('messages').delete().eq('id', id).eq('sender', cfg.me); if (r.error) throw sbErr(r.error); tombs.splice(tombs.indexOf(id), 1); LS.set('chat.tomb.' + cfg.me, tombs); }
      for (const m of CHAT.msgs.filter(x => x.pend && x.from === cfg.me)) {
        const crew = isCrewKey(m.to);
        if (crew && m.to !== crewKey()) { m.fail = true; m.pend = false; changed = true; continue; }   // Crew inzwischen verlassen
        const rcpts = {};
        for (const id of crew ? crewMates() : [m.to]) { const pub = await peerPub(id); if (pub) rcpts[id] = pub; }
        if (!crew && !rcpts[m.to]) continue;                               // Empfänger hat noch keinen Schlüssel: bleibt wartend
        const o = { text: m.text }; if (m.spot) { o.spot = m.spot; o.spotOwner = m.spotOwner; }
        if (m.re) o.re = m.re; if (m.react) o.react = m.react;
        const s = await sealMsg(o, rcpts);
        const r = await sb.from('messages').insert({ id: m.id, ...(crew ? { crew_id: CREW.id } : { recipient: m.to }), ts: m.ts, ...s });
        if (r.error && sbErr(r.error).code !== 'duplicate') { const c = sbErr(r.error).code; if (c === 'network') throw r.error; m.fail = true; changed = true; continue; }
        m.pend = false; m.sv = true; delete m.fail; changed = true;
      }
      if (changed) saveChat();
      const since = new Date(Date.now() - CHAT_DAYS * 864e5).toISOString();
      const lr = await sb.from('messages').select('id,sender,recipient,crew_id,ts,iv,ct,keys').gt('ts', since).order('ts', { ascending: true });
      if (lr.error) throw sbErr(lr.error);
      const list = lr.data || [];
      const have = new Set(CHAT.msgs.map(m => m.id)), onServer = new Set(list.map(x => x.id));
      for (const x of list) {
        if (have.has(x.id)) { const m = CHAT.msgs.find(y => y.id === x.id); if (m && !m.sv) { m.sv = true; changed = true; } continue; }
        const to = x.crew_id ? 'crew:' + x.crew_id : x.recipient;
        if (!PEOPLE.includes(x.sender) || !(PEOPLE.includes(to) || to === crewKey())) continue;
        try {
          const o = await openMsg(x);
          if (!o || typeof o.text !== 'string' || !o.text.trim()) continue;
          const m = { id: x.id, from: x.sender, to, ts: new Date(x.ts).toISOString(), text: o.text.slice(0, CHAT_LEN), sv: true };
          if (typeof o.spot === 'string' && PEOPLE.includes(o.spotOwner)) { m.spot = o.spot.slice(0, 64); m.spotOwner = o.spotOwner; }
          if (typeof o.re === 'string') m.re = o.re.slice(0, 64);
          if (m.re && isEmoji(o.react)) m.react = o.react;
          CHAT.msgs.push(m); changed = true;
        } catch (e) { /* nicht lesbar (anderer Schlüssel): überspringen */ }
      }
      // Was schon auf dem Server war und dort fehlt, wurde vom Absender gelöscht. Lokale Altnachrichten (ohne sv) bleiben.
      const n = CHAT.msgs.length;
      CHAT.msgs = CHAT.msgs.filter(m => m.pend || !m.sv || onServer.has(m.id));
      if (CHAT.msgs.length !== n) changed = true;
      CHAT.msgs.sort((a, b) => a.ts.localeCompare(b.ts)); pruneChat();
      if (changed) saveChat();
    } catch (e) { /* nächster Versuch beim nächsten Sync */ }
    finally { chatSyncing = null; if (changed) chatChanged(); }
  })();
  return chatSyncing;
}
function chatSend(to, text, ref = {}) {
  text = String(text || '').trim().slice(0, CHAT_LEN); if (!text || !chatTargets().includes(to)) return;
  if (!CHAT.loaded) loadChat();
  const m = { id: uid(), from: cfg.me, to, ts: new Date().toISOString(), text, pend: true };
  if (ref.spot) { m.spot = ref.spot; m.spotOwner = ref.spotOwner; }
  if (ref.re) m.re = ref.re; if (ref.react) m.react = ref.react;
  CHAT.msgs.push(m); saveChat(); chatChanged(); chatSync();
}
// Neue Nachrichten: im offenen Chat nur die Liste tauschen (Eingabe und Tastatur bleiben), sonst neu zeichnen
function chatChanged() {
  if (view === 'chat') {
    const el = $('#chat-msgs'), p = CHAT.open; if (!el || !p) return;
    const app = $('#app'), atEnd = app.scrollHeight - app.scrollTop - app.clientHeight < 120;
    el.innerHTML = chatMsgsHTML(p); chatMarkRead(p);
    if (atEnd) app.scrollTop = app.scrollHeight;
    return;
  }
  if (['start', 'chats', 'verlauf', 'plan', 'notizen', 'profil', 'glocke'].includes(view)) safeRender();
  else if (view === 'spot-bild') render();
}
function chatBtn() {
  const n = chatUnreadAll();
  return `<a class="iconbtn" href="#chats" aria-label="Chats${n ? ', ' + n + ' ungelesen' : ''}">${ICON.chat}${n ? `<span class="badge">${n}</span>` : ''}</a>`;
}

/* Reaktionen auf einen eigenen Spot: Emojis aus dem Log, Textantworten aus dem Chat */
function spotReactions(id) {
  const out = [], r = st().spotReacts[id] || {};
  Object.entries(r).forEach(([p, x]) => { if (p !== cfg.me) out.push({ p, emoji: x.emoji, ts: x.ts }); });
  CHAT.msgs.forEach(m => { if (m.spot === id && m.from !== cfg.me) out.push({ p: m.from, text: m.text, ts: m.ts }); });
  return out.sort((a, b) => a.ts.localeCompare(b.ts));
}
// klein unten rechts am Bild: Sprechblase mit Anzahl der Antworten, Emojis leicht versetzt übereinander
function reactBadges(id) {
  const rs = spotReactions(id); if (!rs.length) return '';
  const em = rs.filter(r => r.emoji), tx = rs.filter(r => r.text).length;
  return `<span class="rbadges">${tx ? `<span class="rb-tx" aria-label="${tx} ${tx === 1 ? 'Antwort' : 'Antworten'}">${ICON.bubble}${tx}</span>` : ''}${em.length ? `<span class="rb-em" aria-label="Reaktionen ${esc(em.map(r => r.emoji).join(' '))}">${em.slice(-4).map(r => `<span>${esc(r.emoji)}</span>`).join('')}</span>` : ''}</span>`;
}
const reactBubble = r => `<div class="rbub ${r.emoji ? 'emo' : ''}"><a class="rb-av" href="#profil:${encodeURIComponent(r.p)}" data-act="goprof" data-p="${esc(r.p)}" aria-label="Profil von ${nm(r.p)}">${avatar(r.p, 30)}</a><span>${esc(r.emoji || r.text)}</span></div>`;

/* ---------- Chat: Ansichten ---------- */
function viewChats() {
  if (!CHAT.loaded) loadChat();
  const peers = chatPeers();
  const rows = peers.map(p => {
    const last = chatWith(p).filter(m => !chatHidden().includes(m.id)).pop() || chatWith(p).pop(), n = chatUnread(p);
    return `<a class="crow" href="#chat:${encodeURIComponent(p)}">${avatar(p, 50)}<span class="crow-m"><span class="crow-h"><b>${nm(p)}</b><span class="mono small muted">${relDay(last.ts) === 'heute' ? fmtTime(last.ts) : fmtDate(last.ts)}</span></span><span class="crow-l"><span class="${n ? 'unread' : 'muted'}">${last.from === cfg.me ? 'Du: ' : ''}${last.spot ? '↩ Spot · ' : ''}${esc(last.text)}</span>${n ? `<span class="cnt">${n}</span>` : ''}</span></span></a>`;
  }).join('');
  return `<h1 class="display" style="font-size:30px">Chats</h1>
    ${CK.state === 'vault' ? `<section class="card notice"><b>Vault öffnen</b><span class="small">Deine Chats sind mit deinem Vault gesichert. Öffne einmal den Vault, dann kannst du sie auch auf diesem Handy lesen und schreiben.</span><a class="btn small" href="#vault" style="align-self:flex-start">Vault öffnen</a></section>` : ''}
    ${peers.length ? `<section class="card" style="padding:2px 16px;gap:0">${rows}</section>` : `<section class="card cempty"><span class="cempty-i">${ICON.chat.replace('width="20" height="20"', 'width="24" height="24"')}</span><b>Noch keine Chats</b><span class="small muted">Tippe auf +, um deinem Gym Buddy zu schreiben. Ein Chat erscheint hier, sobald die erste Nachricht da ist.</span></section>`}
    <span class="lockline">${ICON.lock.replace('width="22" height="22"', 'width="12" height="12"')}Verschlüsselt · Nachrichten verschwinden nach ${CHAT_DAYS} Tagen</span>
    <button class="fab" data-act="chat-new" aria-label="Neuer Chat">${ICON.plus.replace('width="16" height="16"', 'width="24" height="24"')}</button>`;
}
function chatNewSheet(q = '') {
  const list = chatTargets().filter(p => !q || pname(p).toLowerCase().includes(q.toLowerCase()));
  sheet(`<h2>Neuer Chat</h2>
    <label class="cn-search">${ICON.search.replace('<svg ', '<svg width="18" height="18" ')}<input id="cn-q" type="search" placeholder="Buddy-ID suchen" aria-label="Buddy-ID suchen" value="${esc(q)}" autocomplete="off"></label>
    <span class="eyebrow">Gym Buddys</span>
    <div class="cn-list">${list.map(p => `<button class="cn-row glass" data-act="chat-open" data-p="${esc(p)}">${avatar(p, 46)}<span><b>${nm(p)}</b><span class="small muted">${chatWith(p).length ? 'Chat fortsetzen' : 'Neuen Chat beginnen'}</span></span><span class="cn-go">Schreiben</span></button>`).join('') || '<div class="empty">Niemand gefunden.</div>'}</div>
    <a class="cn-add" href="#buddies" data-act="mclose"><span class="cn-plus">${ICON.plus.replace('width="16" height="16"', 'width="20" height="20"')}</span><span>Gym Buddy hinzufügen<br><span class="small">Über die GymBuddy-ID oder den QR-Code</span></span></a>
    <button class="btn ghost" data-act="mclose">Abbrechen</button>`);
}
// Spot im Chat: solange er verfügbar ist, öffnet Antippen ihn erneut (eigener in der Galerie-Ansicht, fremder im Ansehen)
function chatSpotThumb(id, owner) {
  const g = owner === cfg.me ? SPOT.gallery.find(x => x.id === id) : SPOT.inbox.find(x => x.id === id);
  if (!g || (owner === cfg.me && !spotLive(g, CHAT.open || partner()))) return `<span class="cs-mini gone">Spot<br>abge&shy;laufen</span>`;
  const img = `<img src="${spotUrl(g)}" alt="Spot von ${esc(owner === cfg.me ? 'dir' : owner)}">`;
  return owner === cfg.me ? `<a class="cs-mini" href="#spot-bild:${encodeURIComponent(id)}" aria-label="Deinen Spot öffnen">${img}</a>` : `<button type="button" class="cs-mini" data-act="spot-replay" data-id="${esc(id)}" aria-label="Spot von ${esc(owner)} ansehen">${img}</button>`;
}
// einen Spot des anderen (noch einmal) ansehen, zurück geht es dorthin, wo man herkam
function openSpotReplay(id) {
  const s = SPOT.inbox.find(x => x.id === id);
  if (!s) { toast('Der Spot ist abgelaufen'); return; }
  SPOT.view = { list: [s], i: 0, t0: 0, el: 0, paused: false, raf: 0, down: null, back: location.hash || '#start' };
  location.hash = '#spots';
}
// 3.11.2: eigener Spot steht nur im Chat mit denen, die ihn bekommen haben (vorher in jedem Chat, auch bei neuen Buddys).
// Ohne gespeicherte Empfänger (aus der Sicherung geholt) zählt nur, wer ihn gesehen hat.
function spotTo(g, p) {
  const got = q => (Array.isArray(g.to) ? g.to.includes(q) : spotSeenBy(g.id, q));
  return isCrewKey(p) ? crewMates().some(got) : got(p);
}
function spotLive(g, p) {
  const age = Date.now() - new Date(g.created);
  return age < SPOT_MAX && !(age > SPOT_LIFE && spotSeenBy(g.id, p));
}
function chatMsgsHTML(p) {
  const me = cfg.me, lim = Date.now() - CHAT_DAYS * 864e5;
  const items = chatWith(p).map(m => ({ ts: m.ts, m }));
  SPOT.gallery.forEach(g => { if (g.person === me && g.shared && spotTo(g, p) && new Date(g.created).getTime() > lim) items.push({ ts: g.created, g }); });
  SPOT.inbox.forEach(x => { if (x.person === p) items.push({ ts: x.created, x }); });
  items.sort((a, b) => a.ts.localeCompare(b.ts));
  const hidden = new Set(chatHidden());
  let lastDay = '', out = '';
  items.forEach(({ ts, m, g, x }) => {
    const dk = dateKey(ts);
    if (dk !== lastDay) { lastDay = dk; out += `<div class="cday">${esc(relDay(ts) === 'heute' ? 'Heute' : relDay(ts) === 'gestern' ? 'Gestern' : fmtDate(ts))}</div>`; }
    if (x) {
      const seen = spotSeenBy(x.id, me), left = Math.max(1, Math.ceil((SPOT_LIFE - (Date.now() - new Date(x.created))) / 864e5));
      out += `<div class="cmsg them"><button type="button" class="cs-spot ${seen ? '' : 'new'}" data-act="spot-replay" data-id="${esc(x.id)}" aria-label="Spot von ${nm(p)} ansehen"><img src="${spotUrl(x)}" alt="">${seen ? '' : '<span class="cs-new">Neu · antippen</span>'}</button><span class="ctime">Spot · ${fmtTime(ts)}${seen ? ` · noch ${left} ${left === 1 ? 'Tag' : 'Tage'}` : ''}</span></div>`;
      return;
    }
    if (g) {
      if (!spotLive(g, p)) { out += `<div class="cmsg me"><span class="cs-gone">${ICON.cam.replace('width="22" height="22"', 'width="14" height="14"')}Spot abgelaufen</span><span class="ctime">${fmtTime(ts)}</span></div>`; return; }
      const seen = spotSeenBy(g.id, p), left = Math.max(1, Math.ceil((SPOT_LIFE - (Date.now() - new Date(g.created))) / 864e5));
      out += `<div class="cmsg me"><a class="cs-spot" href="#spot-bild:${encodeURIComponent(g.id)}"><img src="${spotUrl(g)}" alt="Dein Spot">${reactBadges(g.id)}</a><span class="ctime">Spot · ${fmtTime(ts)} · ${seen ? (Date.now() - new Date(g.created) < SPOT_LIFE ? `noch ${left} ${left === 1 ? 'Tag' : 'Tage'}` : 'gesehen') : 'noch nicht gesehen'}</span></div>`;
      return;
    }
    if (m.react || hidden.has(m.id)) return;
    const mine = m.from === me;
    const bub = `<div class="cbub">${chatQuote(m)}<span class="ctext">${esc(m.text)}</span></div>`;
    const body = m.spot ? `<div class="crep">${mine ? bub + chatSpotThumb(m.spot, m.spotOwner) : chatSpotThumb(m.spot, m.spotOwner) + bub}</div>` : bub;
    const name = `<span class="cname" style="color:${mine ? 'var(--fg)' : nameColor(m.from)}">${mine ? 'Du' : nm(m.from)}</span>`;
    const inner = `${name}${body}${chatReacts(m.id)}<span class="ctime">${fmtTime(ts)}${m.fail ? ' · nicht zugestellt' : m.pend ? ' · wird gesendet' : ''}</span>`;
    out += mine ? `<div class="cmsg me" id="cm-${esc(m.id)}" data-mid="${esc(m.id)}">${inner}</div>`
      : `<div class="cmsg them has-av" id="cm-${esc(m.id)}" data-mid="${esc(m.id)}"><span class="cav">${avatar(m.from, 28)}</span><div class="cmcol">${inner}</div></div>`;
  });
  return out || `<div class="empty" style="margin:auto 0 0">Schreib ${nm(p)} die erste Nachricht.</div>`;
}
function viewChat(p) {
  if (!CHAT.loaded) loadChat();
  CHAT.open = p;
  const crew = isCrewKey(p);
  const sub = crew ? `Crew · ${['Du', ...crewMates().map(id => nm(id))].join(', ')}` : `${ICON.lock.replace('width="22" height="22"', 'width="12" height="12"')}verschlüsselt · ${CHAT_DAYS} Tage`;
  return `<div class="chat-head"><div class="chat-head-in">${backBtn('chats')}<a class="chat-prof" href="${crew ? '#crew' : '#profil:' + encodeURIComponent(p)}" ${crew ? '' : `data-act="goprof" data-p="${esc(p)}"`} aria-label="${crew ? 'Crew-Info' : 'Profil von ' + nm(p)}">${avatar(p, 36)}</a><span class="chat-who"><b>${nm(p)}</b><span class="lockline${crew ? ' crewline' : ''}">${sub}</span></span></div></div>
    <main class="view chat-view"><div class="chat-msgs" id="chat-msgs">${chatMsgsHTML(p)}</div></main>
    <form class="chat-bar" id="chatform" novalidate>${chatReplyBar(p)}
      <a class="iconbtn" href="#kamera" aria-label="Spot aufnehmen">${ICON.cam.replace('width="22" height="22"', 'width="20" height="20"')}</a>
      <label class="chat-in glass"><input id="chat-in" placeholder="Nachricht" aria-label="Nachricht an ${nm(p)}" autocomplete="off" enterkeyhint="send" maxlength="${CHAT_LEN}" value="${esc(CHAT.draft && CHAT.draft[p] || '')}"></label>
      <button class="chat-send" type="submit" aria-label="Senden">${ICON.send}</button>
    </form>`;
}
// Eigene Nachricht für beide löschen: verschwindet hier sofort und beim anderen mit dem nächsten Abgleich
function chatDelete(id, quiet) {
  const m = CHAT.msgs.find(x => x.id === id); if (!m || m.from !== cfg.me) return;
  // mit der Nachricht verschwinden auch die eigenen Reaktionen darauf
  const gone = [m, ...CHAT.msgs.filter(x => x.react && x.re === id && x.from === cfg.me)];
  CHAT.msgs = CHAT.msgs.filter(x => !gone.includes(x)); saveChat();
  const t = LS.get('chat.tomb.' + cfg.me, []); gone.forEach(x => { if (!x.pend) t.push(x.id); }); LS.set('chat.tomb.' + cfg.me, t);
  chatChanged(); chatSync(); if (!quiet) toast('Nachricht gelöscht');
}
/* Antworten: Zitat in der Blase in der Farbe der zitierten Person, eigene Nachrichten weiß. Antippen springt zum Original. */
function chatQuote(m) {
  if (!m.re) return '';
  const q = CHAT.msgs.find(x => x.id === m.re && !x.react);
  if (!q) return '<span class="cquote gone">Nachricht nicht mehr da</span>';
  const own = q.from === cfg.me;
  return `<button type="button" class="cquote" data-act="cm-jump" data-id="${esc(q.id)}" style="--qc:${own ? '#fff' : nameColor(q.from)};--qf:${own ? '#000' : AV_FILL[avIdx(q.from)]}"><b>${own ? 'Du' : nm(q.from)}</b><span>${esc(q.text.slice(0, 140))}</span></button>`;
}
// Reaktionen unter einer Nachricht: jedes Emoji einmal, ab zwei Reaktionen mit Anzahl
function chatReacts(id) {
  const rx = CHAT.msgs.filter(x => x.react && x.re === id); if (!rx.length) return '';
  return `<span class="creact" aria-label="Reaktionen: ${esc(rx.map(x => (x.from === cfg.me ? 'du ' : pname(x.from) + ' ') + x.react).join(', '))}">${[...new Set(rx.map(x => x.react))].map(esc).join('')}${rx.length > 1 ? `<i>${rx.length}</i>` : ''}</span>`;
}
const chatHidden = () => LS.get('chat.hidden.' + cfg.me, []) || [];
function chatReplyBar(p) {
  const r = CHAT.reply && CHAT.reply.p === p ? CHAT.msgs.find(x => x.id === CHAT.reply.id) : null;
  if (!r) return '';
  const own = r.from === cfg.me;
  return `<div class="chat-reply glass" id="chat-reply" style="--qc:${own ? '#fff' : nameColor(r.from)}"><span><b>Antwort an ${own ? 'dich' : nm(r.from)}</b><em>${esc(r.text.slice(0, 120))}</em></span><button type="button" data-act="cm-reply-x" aria-label="Antwort abbrechen">${ICON.x || '×'}</button></div>`;
}
function refreshReplyBar() {
  const f = $('#chatform'); if (!f) return;
  const old = $('#chat-reply'); if (old) old.remove();
  f.insertAdjacentHTML('afterbegin', chatReplyBar(CHAT.open));
}
// Eigene Reaktion setzen, wechseln oder (gleiches Emoji noch einmal) zurücknehmen. Reist verschlüsselt wie eine Nachricht.
function chatReact(id, emoji) {
  const m = CHAT.msgs.find(x => x.id === id); if (!m || m.react || !isEmoji(emoji)) return;
  const p = isCrewKey(m.to) ? m.to : m.from === cfg.me ? m.to : m.from;
  const old = CHAT.msgs.find(x => x.react && x.re === id && x.from === cfg.me);
  if (old) chatDelete(old.id, true);
  if (!old || old.react !== emoji) chatSend(p, emoji, { re: id, react: emoji });
}
/* Gedrückt halten: Reaktionen (wie in der Spot-Ansicht, + für ein eigenes Emoji), Antworten, Kopieren, Melden bzw. Löschen */
const CM_EMOJI = ['💪', '🔥', '👏'];
function openChatMenu(id, emojiMode) {
  const m = CHAT.msgs.find(x => x.id === id); if (!m) return;
  const mine = m.from === cfg.me, myR = (CHAT.msgs.find(x => x.react && x.re === id && x.from === cfg.me) || {}).react;
  const ic = (d) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  $('#modal').innerHTML = `<div class="cm-ov" data-act="mclose-bg"><div class="cm-box ${mine ? 'me' : 'them'}" role="dialog" aria-modal="true" aria-label="Nachricht von ${mine ? 'dir' : nm(m.from)}">
    <div class="cm-emo" role="group" aria-label="Reagieren">${CM_EMOJI.map(e => `<button type="button" data-act="cm-react" data-id="${esc(id)}" data-v="${e}" aria-label="Reagieren mit ${e}" aria-pressed="${myR === e}">${e}</button>`).join('')}<button type="button" class="cm-plus" data-act="cm-emoji" data-id="${esc(id)}" aria-label="Eigenes Emoji wählen" aria-pressed="${!!myR && !CM_EMOJI.includes(myR)}">${myR && !CM_EMOJI.includes(myR) ? esc(myR) : ICON.plus.replace('width="16" height="16"', 'width="20" height="20"')}</button></div>
    ${emojiMode ? `<form class="cm-emo-in" id="cm-emo-form" data-id="${esc(id)}" novalidate><input id="cm-emo-in" placeholder="Emoji tippen" aria-label="Eigenes Emoji als Reaktion" maxlength="16" autocomplete="off" enterkeyhint="send"><button class="btn small" type="submit">Senden</button></form>` : ''}
    <div class="cm-msg">${esc(m.text)}</div>
    ${emojiMode ? '<span class="small muted cm-hint">Tippe ein Emoji, auf der Tastatur über 😀 oder 🌐.</span>' : `<div class="cm-acts">
      <button type="button" data-act="cm-reply" data-id="${esc(id)}">Antworten${ic('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 5 5v6"/>')}</button>
      <button type="button" data-act="cm-copy" data-id="${esc(id)}">Kopieren${ic('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>')}</button>
      ${mine ? `<button type="button" class="danger-t" data-act="cm-del2" data-id="${esc(id)}">Für alle löschen${ic('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>')}</button>`
        : `<button type="button" class="danger-t" data-act="cm-report" data-id="${esc(id)}">Melden${ic('<path d="M5 21V4h11l-1.5 4L16 12H5"/>')}</button>`}
    </div>`}
  </div></div>`;
  if (emojiMode) setTimeout(() => { const i = $('#cm-emo-in'); if (i) i.focus(); }, 30);
}
// Gesten im Chat: nach rechts wischen = antworten, gedrückt halten = Menü, doppelt tippen = 🔥 (nur fremde Nachrichten)
let CG = null, CG_TAP = { id: '', t: 0 };
function cgReset() { if (CG) { clearTimeout(CG.lp); if (CG.row) { CG.row.style.transition = 'transform .18s ease-out'; CG.row.style.transform = ''; CG.row.classList.remove('rep-ready'); } } CG = null; }
document.addEventListener('pointerdown', ev => {
  if (view !== 'chat' || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  const row = ev.target.closest('.cmsg[data-mid]');
  if (!row || ev.target.closest('a, .cs-spot, .cs-mini, .cquote')) return;
  CG = { row, id: row.dataset.mid, x0: ev.clientX, y0: ev.clientY, dx: 0, mode: null, t0: Date.now() };
  CG.lp = setTimeout(() => { if (CG && !CG.mode) { CG.mode = 'menu'; if (navigator.vibrate) navigator.vibrate(8); openChatMenu(CG.id); } }, 450);
});
document.addEventListener('pointermove', ev => {
  if (!CG || view !== 'chat') return;
  const dx = ev.clientX - CG.x0, dy = ev.clientY - CG.y0;
  if (!CG.mode) {
    if (Math.abs(dy) > 10 || dx < -10) { clearTimeout(CG.lp); CG = null; return; }
    if (dx > 10 && dx > Math.abs(dy)) { CG.mode = 'swipe'; clearTimeout(CG.lp); } else return;
  }
  if (CG.mode !== 'swipe') return;
  CG.dx = dx; const d = Math.max(0, Math.min(dx, 80));
  CG.row.style.transition = 'none'; CG.row.style.transform = `translateX(${d}px)`; CG.row.classList.toggle('rep-ready', d > 56);
});
document.addEventListener('pointerup', () => {
  if (!CG) return;
  const c = CG; clearTimeout(c.lp);
  if (c.mode === 'swipe' && c.dx > 56) { CHAT.reply = { p: CHAT.open, id: c.id }; refreshReplyBar(); const i = $('#chat-in'); if (i) i.focus(); }
  if (!c.mode && Date.now() - c.t0 < 300) {
    const m = CHAT.msgs.find(x => x.id === c.id);
    if (m && m.from !== cfg.me && CG_TAP.id === c.id && Date.now() - CG_TAP.t < 320) { chatReact(c.id, '🔥'); CG_TAP = { id: '', t: 0 }; }
    else CG_TAP = { id: c.id, t: Date.now() };
  }
  cgReset();
});
document.addEventListener('pointercancel', cgReset);
document.addEventListener('submit', e => {
  if (e.target.id !== 'cm-emo-form') return;
  e.preventDefault();
  const v = ($('#cm-emo-in').value || '').trim();
  if (!isEmoji(v)) { toast('Bitte ein einzelnes Emoji eingeben'); return; }
  chatReact(e.target.dataset.id, v); closeModal();
});
function chatSubmit() {
  const p = CHAT.open, inp = $('#chat-in'); if (!p || !inp) return;
  const t = inp.value.trim(); if (!t) return;
  inp.value = ''; if (CHAT.draft) delete CHAT.draft[p];
  const re = CHAT.reply && CHAT.reply.p === p ? CHAT.reply.id : '';
  CHAT.reply = null; refreshReplyBar();
  chatSend(p, t, re ? { re } : {});
  const app = $('#app'); app.scrollTop = app.scrollHeight;
}

/* Spot mit Reaktionen als Bild: Blasen unten rechts wie in der Ansicht */
async function spotWithReactions(g) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = spotUrl(g); });
  const W = img.naturalWidth, H = img.naturalHeight, k = W / 390;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, W, H);
  const avImgs = {};
  for (const p of PEOPLE) { const a = st().avatars[p]; if (a) avImgs[p] = await new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = a; }); }
  const rs = spotReactions(g.id), right = W - 16 * k, maxW = 250 * k, pad = 13 * k, avR = 15 * k;
  const lines = (t, w) => { const ws = t.split(/\s+/), out = []; let l = ''; ws.forEach(word => { const tryL = l ? l + ' ' + word : word; if (x.measureText(tryL).width > w && l) { out.push(l); l = word; } else l = tryL; }); if (l) out.push(l); return out; };
  let y = H - 40 * k;
  for (const r of rs.slice().reverse()) {
    const emo = !!r.emoji;
    x.font = emo ? `${26 * k}px system-ui, sans-serif` : `600 ${15 * k}px Geist, system-ui, sans-serif`;
    const lh = emo ? 30 * k : 20 * k, ls = emo ? [r.emoji] : lines(r.text, maxW - 2 * pad - avR);
    const tw = Math.max(...ls.map(l => x.measureText(l).width));
    const bw = tw + pad + avR + 8 * k, bh = ls.length * lh + (emo ? 12 : 18) * k, bx = right - bw, by = y - bh;
    x.fillStyle = 'rgba(0,0,0,.55)'; x.beginPath(); x.roundRect ? x.roundRect(bx, by, bw, bh, 18 * k) : x.rect(bx, by, bw, bh); x.fill();
    x.fillStyle = '#fff'; x.textBaseline = 'middle';
    ls.forEach((l, i) => x.fillText(l, bx + avR + 8 * k, by + (emo ? 6 : 9) * k + lh * (i + .5)));
    const cx = bx, cy = by + bh / 2;
    x.save(); x.beginPath(); x.arc(cx, cy, avR + 2 * k, 0, Math.PI * 2); x.fillStyle = '#000'; x.fill();
    x.beginPath(); x.arc(cx, cy, avR, 0, Math.PI * 2); x.clip();
    if (avImgs[r.p]) x.drawImage(avImgs[r.p], cx - avR, cy - avR, avR * 2, avR * 2);
    else { x.fillStyle = '#2a2a2a'; x.fillRect(cx - avR, cy - avR, avR * 2, avR * 2); x.fillStyle = '#fff'; x.font = `700 ${12 * k}px Unbounded, system-ui, sans-serif`; x.textAlign = 'center'; x.fillText(r.p[0], cx, cy); x.textAlign = 'start'; }
    x.restore();
    y = by - 10 * k;
  }
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.92));
}

/* ---------- Siegel: Regel „erste Zeile bestimmt die Breite“, danach festes Bild ---------- */
let _measure = null;
function inkBox(font, text) {
  _measure = _measure || document.createElement('canvas').getContext('2d');
  _measure.font = font; const m = _measure.measureText(text);
  return { w: m.actualBoundingBoxLeft + m.actualBoundingBoxRight, l: m.actualBoundingBoxLeft };
}
function sealLayout(ctx, dark) {
  const K = 100, day = !!ctx.tone;
  const hf = day ? '800 100px Unbounded' : '700 100px "Geist Mono"';
  const head = inkBox(hf, ctx.head), W = head.w;
  const main = dark ? '#000' : '#fff', soft = dark ? 'rgba(0,0,0,.66)' : 'rgba(255,255,255,.72)';
  let y = (day ? 0.77 : 0.73) * K;
  const items = [{ text: ctx.head, family: day ? 'Unbounded' : 'Geist Mono', weight: day ? 800 : 700, size: K, x: head.l, y, fill: day ? TONE_HEX[ctx.tone] : main }];
  ctx.lines.forEach(([text, role], i) => {
    const wt = role === 'sub' ? 700 : 500, b = inkBox(`${wt} 100px "Geist Mono"`, text), s = 100 * W / b.w;
    y += (i ? 0.075 : 0.10) * K + 0.73 * s;
    items.push({ text, family: 'Geist Mono', weight: wt, size: s, x: b.l * s / 100, y, fill: role === 'time' ? soft : main });
  });
  return { W, H: y + 2, items, shadow: dark ? 'rgba(255,255,255,.45)' : 'rgba(0,0,0,.55)' };
}
function sealSVG(L) {
  const t = L.items.map(i => `<text x="${i.x.toFixed(2)}" y="${i.y.toFixed(2)}" font-family="${i.family === 'Unbounded' ? 'Unbounded' : 'Geist Mono'}" font-weight="${i.weight}" font-size="${i.size.toFixed(2)}" fill="${i.fill}">${esc(i.text)}</text>`).join('');
  return `<svg viewBox="0 0 ${L.W.toFixed(2)} ${L.H.toFixed(2)}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block;overflow:visible;filter:drop-shadow(0 1px 3px ${L.shadow})">${t}</svg>`;
}
function drawSeal(c, L, x, y, scale) {
  c.save(); c.translate(x, y); c.scale(scale, scale);
  c.shadowColor = L.shadow; c.shadowBlur = 9; c.shadowOffsetY = 3;
  L.items.forEach(i => { c.font = `${i.weight} ${i.size}px ${i.family === 'Unbounded' ? 'Unbounded' : '"Geist Mono"'}`; c.fillStyle = i.fill; c.fillText(i.text, i.x, i.y); });
  c.restore();
}
const hashStr = s => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); };
function spotContext(at) {
  const date = `${pad2(at.getDate())}.${pad2(at.getMonth() + 1)}.${String(at.getFullYear()).slice(2)}`, time = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
  if (draft) {
    const { done, tot } = workCount();
    const sub = done === 0 ? 'LOS GEHT’S' : done >= tot ? 'ALLE SÄTZE' : `SATZ ${done} VON ${tot}`;
    return { kind: 'live', day: draft.day, tone: DAY_TONE[draft.day], head: dlDraft(), lines: [[sub, 'sub'], [`${date} · ${time}`, 'time']] };
  }
  const w = st().workouts.filter(x => x.person === cfg.me && dateKey(x.ts) === dateKey(at)).pop();
  if (w) return { kind: 'done', day: w.data.day, tone: DAY_TONE[w.data.day], head: dl(w.data.day), lines: [[SPOT_WORDS[hashStr(dateKey(at)) % SPOT_WORDS.length], 'sub'], [`${date} · ${time}`, 'time']] };
  return { kind: 'date', head: date, lines: [[`${time} UHR`, 'sub']] };
}
async function spotFonts() {
  try { await Promise.all(['800 100px Unbounded', '700 100px "Geist Mono"', '500 100px "Geist Mono"', '500 20px "Geist Mono"'].map(f => document.fonts.load(f))); } catch (e) { /* Ersatzschrift */ }
}

/* ---------- Kamera ---------- */
async function startCamera() {
  stopCamera();
  const v = $('#cam-v'); if (!v) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camFallback(); return; }
  try {
    SPOT.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: SPOT.facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    if (view !== 'kamera') { stopCamera(); return; }
    const el = $('#cam-v'); if (!el) { stopCamera(); return; }
    el.srcObject = SPOT.stream; el.classList.toggle('mirror', SPOT.facing === 'user');
    await el.play().catch(() => {});
  } catch (e) { camFallback(); }
}
function stopCamera() { if (SPOT.stream) { SPOT.stream.getTracks().forEach(t => t.stop()); SPOT.stream = null; } }
function camFallback() { const f = $('#cam-fb'); if (f) f.hidden = false; }
function shoot() {
  const v = $('#cam-v'); if (!v || !v.videoWidth) { camFallback(); return; }
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  const x = c.getContext('2d');
  if (SPOT.facing === 'user') { x.translate(c.width, 0); x.scale(-1, 1); }
  x.drawImage(v, 0, 0);
  c.toBlob(b => openEditor(b), 'image/jpeg', 0.92);
}
async function openEditor(blob) {
  stopCamera();
  const url = URL.createObjectURL(blob);
  const img = new Image(); img.src = url;
  try { await img.decode(); } catch (e) { toast('Das Bild konnte nicht gelesen werden.'); return; }
  await spotFonts();
  const at = new Date(), ctx = spotContext(at);
  SPOT.ed = { img, url, at, ctx, filter: 1, text: '', textY: 0.36, textSize: 0.052, dark: false, bar: true, seal: { x: 0.06, y: 0.70, w: ctx.tone ? 0.42 : 0.34 }, editing: false };
  location.hash = '#spot';
}
function viewCamera() {
  const last = SPOT.gallery.slice(-3), op = [0.35, 0.65, 1].slice(3 - last.length);
  const thumbs = last.map((g, i) => `<div class="cam-thw"><a class="cam-th" href="#spot-bild:${encodeURIComponent(g.id)}"><img src="${spotUrl(g)}" alt="Spot vom ${fmtDate(g.created)}" style="opacity:${op[i]}">${others().some(o => spotSeenBy(g.id, o)) ? `<span class="seen" aria-label="gesehen">${ICON.eye}</span>` : ''}</a><button class="cam-x" data-act="cam-del" data-id="${esc(g.id)}" aria-label="Spot vom ${fmtDate(g.created)} löschen"><i>${ICON.x}</i></button></div>`).join('');
  return `<div class="cam">
    <video id="cam-v" playsinline autoplay muted></video>
    ${last.length ? `<div class="cam-last"><span class="eyebrow">Letzte Spots</span><div class="cam-ths">${thumbs}</div></div>` : ''}
    <div class="cam-fb" id="cam-fb" hidden><span class="muted">Kein Live-Bild verfügbar.</span><label class="btn primary">Kamera öffnen<input type="file" id="sp-file2" accept="image/*" capture="environment" hidden></label></div>

    <div class="cam-ctl">
      <label class="tool big" aria-label="Aus Mediathek wählen">${ICON.img}<input type="file" id="sp-file" accept="image/*" hidden></label>
      <button class="shutter" data-act="sp-shoot" aria-label="Foto aufnehmen"><i></i></button>
      <button class="tool big" data-act="sp-flip" aria-label="Kamera drehen">${ICON.flip}</button>
    </div>
  </div>`;
}

/* ---------- Editor ---------- */
function viewEditor() {
  const e = SPOT.ed;
  return `<div class="sp-stage" id="sp-stage">
    <img class="sp-photo" src="${e.url}" alt="">
    <div class="sp-text ${e.dark ? 'dark' : ''} ${e.bar ? '' : 'nobar'}" id="sp-text" ${e.text || e.editing ? '' : 'hidden'} contenteditable="${e.editing ? 'plaintext-only' : 'false'}" spellcheck="false"></div>
    <div class="sp-fl" id="sp-fl"><div class="sp-seal" id="sp-seal"></div></div>
    <div class="sp-top">
      <button class="tool" data-act="sp-cancel" aria-label="Verwerfen">${ICON.x}</button>
      <div class="sp-tools">
        <button class="tool" data-act="sp-text" aria-label="Text">Aa</button>
        <button class="tool" data-act="sp-dark" aria-label="Schrift ${e.dark ? 'schwarz' : 'weiß'}"><span class="half ${e.dark ? 'inv' : ''}"></span></button>
        <button class="tool ${e.bar ? '' : 'off'}" data-act="sp-bar" aria-label="Balken hinter dem Text ${e.bar ? 'an' : 'aus'}">${ICON.barT}</button>
      </div>
    </div>
    <input type="range" class="sp-size" id="sp-size" min="0.03" max="0.11" step="0.002" value="${e.textSize}" aria-label="Textgröße" ${e.text || e.editing ? '' : 'hidden'}>
    <div class="sp-dots"><i class="${e.filter === 0 ? 'on' : ''}"></i><i class="${e.filter === 1 ? 'on' : ''}"></i></div>
    <div class="sp-send"><button class="btn primary" data-act="sp-send" id="sp-send-b">${others().length === 1 ? `Senden an ${nm(others()[0])}` : others().length ? 'An deine Buddys senden' : 'Speichern'} ${ICON.right}</button></div>
  </div>`;
}
function layoutEditor() {
  const e = SPOT.ed, stage = $('#sp-stage'); if (!e || !stage) return;
  const W = stage.clientWidth, H = stage.clientHeight;
  const t = $('#sp-text');
  t.style.top = (e.textY * H) + 'px'; t.style.fontSize = (e.textSize * W) + 'px';
  if (!e.editing && t.textContent !== e.text) t.textContent = e.text;
  const s = $('#sp-seal');
  if (!s.firstChild || s.dataset.dark !== String(e.dark)) { s.innerHTML = sealSVG(sealLayout(e.ctx, e.dark)); s.dataset.dark = String(e.dark); }
  s.style.left = (e.seal.x * W) + 'px'; s.style.top = (e.seal.y * H) + 'px'; s.style.width = (e.seal.w * W) + 'px';
  $('#sp-fl').style.transform = e.filter === 1 ? 'translateX(0)' : 'translateX(100%)';
}
function editText() {
  const e = SPOT.ed; e.editing = true;
  const t = $('#sp-text'); t.hidden = false; t.setAttribute('contenteditable', 'plaintext-only');
  if (t.contentEditable !== 'plaintext-only') t.setAttribute('contenteditable', 'true');
  $('#sp-size').hidden = false;
  t.focus();
  const r = document.createRange(); r.selectNodeContents(t); r.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
}
function endText() {
  const e = SPOT.ed; if (!e || !e.editing) return;
  const t = $('#sp-text'); e.text = t.innerText.replace(/\n{3,}/g, '\n\n').trim().slice(0, 240); e.editing = false;
  t.setAttribute('contenteditable', 'false'); t.textContent = e.text; t.hidden = !e.text; $('#sp-size').hidden = !e.text;
}
/* Gesten: Siegel ziehen/skalieren, Text senkrecht ziehen/skalieren, sonst waagerecht wischen = Filter */
const gest = { pts: new Map(), mode: null, start: null };
function edPointerDown(ev) {
  const e = SPOT.ed; if (!e) return;
  if (ev.target.closest('.sp-top, .sp-send, .sp-size') || (e.editing && ev.target.closest('#sp-text'))) return;
  gest.pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  const stage = $('#sp-stage'), W = stage.clientWidth, H = stage.clientHeight;
  if (gest.pts.size === 1) {
    const onSeal = e.filter === 1 && ev.target.closest('#sp-seal'), onText = ev.target.closest('#sp-text');
    gest.mode = onSeal ? 'seal' : onText ? 'text' : 'swipe';
    gest.start = { x: ev.clientX, y: ev.clientY, seal: { ...e.seal }, textY: e.textY, textSize: e.textSize, W, H, t: Date.now() };
  } else if (gest.pts.size === 2) {
    const [a, b] = [...gest.pts.values()];
    gest.mode = gest.mode === 'text' ? 'textpinch' : 'pinch';
    gest.start = { ...gest.start, d: Math.hypot(a.x - b.x, a.y - b.y), seal: { ...e.seal }, textSize: e.textSize };
  }
  try { ev.target.setPointerCapture && $('#sp-stage').setPointerCapture(ev.pointerId); } catch (x) { /* egal */ }
}
function edPointerMove(ev) {
  const e = SPOT.ed; if (!e || !gest.pts.has(ev.pointerId)) return;
  gest.pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  const g = gest.start; if (!g) return;
  if (gest.mode === 'seal') {
    e.seal.x = Math.min(0.95, Math.max(-0.3, g.seal.x + (ev.clientX - g.x) / g.W));
    e.seal.y = Math.min(0.95, Math.max(0, g.seal.y + (ev.clientY - g.y) / g.H));
    layoutEditor();
  } else if (gest.mode === 'text') {
    e.textY = Math.min(0.9, Math.max(0.04, g.textY + (ev.clientY - g.y) / g.H)); layoutEditor();
  } else if ((gest.mode === 'pinch' || gest.mode === 'textpinch') && gest.pts.size >= 2) {
    const [a, b] = [...gest.pts.values()], f = Math.hypot(a.x - b.x, a.y - b.y) / (g.d || 1);
    if (gest.mode === 'textpinch') { e.textSize = Math.min(0.11, Math.max(0.03, g.textSize * f)); $('#sp-size').value = e.textSize; }
    else if (e.filter === 1) { const w = Math.min(0.95, Math.max(0.15, g.seal.w * f)); e.seal.x = g.seal.x - (w - g.seal.w) / 2; e.seal.w = w; }
    layoutEditor();
  } else if (gest.mode === 'swipe') {
    const dx = ev.clientX - g.x;
    if (Math.abs(dx) > 8) { const base = e.filter === 1 ? 0 : g.W; $('#sp-fl').style.transition = 'none'; $('#sp-fl').style.transform = `translateX(${Math.min(g.W, Math.max(0, base + dx))}px)`; }
  }
}
function edPointerUp(ev) {
  const e = SPOT.ed; if (!e || !gest.pts.has(ev.pointerId)) return;
  gest.pts.delete(ev.pointerId);
  const g = gest.start;
  if (gest.mode === 'swipe' && g && gest.pts.size === 0) {
    const dx = ev.clientX - g.x, dy = ev.clientY - g.y;
    $('#sp-fl').style.transition = '';
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) e.filter = dx < 0 ? 1 : 0;
    else if (Math.abs(dx) < 8 && Math.abs(dy) < 8 && Date.now() - g.t < 400) { if (e.editing) endText(); else editText(); }
    layoutEditor();
    document.querySelectorAll('.sp-dots i').forEach((d, i) => d.classList.toggle('on', i === e.filter));
  } else if (gest.mode === 'text' && g && gest.pts.size === 0 && Math.abs(ev.clientY - g.y) < 8 && Date.now() - g.t < 400) editText();
  if (gest.pts.size === 0) { gest.mode = null; gest.start = null; }
}
async function renderSpot() {
  const e = SPOT.ed, stage = $('#sp-stage'), sw = stage.clientWidth, sh = stage.clientHeight;
  const W = 1080, H = Math.min(2400, Math.round(W * sh / sw)), f = W / sw;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const iw = e.img.naturalWidth, ih = e.img.naturalHeight, sc = Math.max(W / iw, H / ih);
  x.drawImage(e.img, (W - iw * sc) / 2, (H - ih * sc) / 2, iw * sc, ih * sc);
  if (e.text) {
    const fs = e.textSize * sw * f, padX = 18 * f, padY = 8 * f, lh = fs * 1.35, maxW = W - 2 * padX;
    x.font = `500 ${fs}px "Geist Mono"`;
    const lines = [];
    e.text.split('\n').forEach(par => {
      let cur = '';
      par.split(/\s+/).forEach(word => {
        const t = cur ? cur + ' ' + word : word;
        if (x.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = word; }
      });
      lines.push(cur);
    });
    const y0 = e.textY * sh * f, boxH = lines.length * lh + 2 * padY;
    if (e.bar) { x.fillStyle = e.dark ? 'rgba(255,255,255,.62)' : 'rgba(0,0,0,.5)'; x.fillRect(0, y0, W, boxH); }
    x.save();
    if (!e.bar) { x.shadowColor = e.dark ? 'rgba(255,255,255,.75)' : 'rgba(0,0,0,.75)'; x.shadowBlur = 6 * f; x.shadowOffsetY = f; }
    x.fillStyle = e.dark ? '#000' : '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    lines.forEach((l, i) => x.fillText(l, W / 2, y0 + padY + lh * (i + 0.5)));
    x.restore();
  }
  if (e.filter === 1) { const L = sealLayout(e.ctx, e.dark); drawSeal(x, L, e.seal.x * W, e.seal.y * sh * f, e.seal.w * W / L.W); }
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
}
async function sendSpot() {
  const e = SPOT.ed; if (!e) return;
  endText();
  const b = $('#sp-send-b'); if (b) { b.disabled = true; b.textContent = 'Sende …'; }
  try {
    const blob = await renderSpot();
    const rec = { id: uid(), person: cfg.me, created: e.at.toISOString(), meta: { kind: e.filter === 1 ? e.ctx.kind : 'none', day: e.ctx.day || null }, img: await blob.arrayBuffer(), shared: false, up: false };
    await SDB.put('gallery', rec);
    closeEditor(); await loadSpots();
    toast(others().length ? `Spot an ${others().length === 1 ? pname(others()[0]) : 'deine Buddys'} gesendet` : 'Spot gespeichert. Sobald du Buddys hast, sehen sie deine Spots.');
    location.hash = '#kamera';
    spotSync().then(() => gallerySync());
  } catch (err) { if (b) { b.disabled = false; b.textContent = 'Senden'; } toast('Spot konnte nicht erstellt werden.'); }
}
function closeEditor() { if (SPOT.ed) URL.revokeObjectURL(SPOT.ed.url); SPOT.ed = null; }

/* ---------- Ansehen ---------- */
function openViewer() {
  const list = unseenSpots(); if (!list.length) { location.hash = '#start'; return; }
  SPOT.view = { list, i: 0, t0: 0, el: 0, paused: false, raf: 0, down: null };
  location.hash = '#spots';
}
function viewViewer() {
  const v = SPOT.view, s = v.list[v.i];
  return `<div class="sv" id="sv">
    <img class="sv-img" src="${spotUrl(s)}" alt="Spot von ${nm(s.person)}">
    <div class="sv-bars">${v.list.map((x, i) => `<i><b style="width:${i < v.i ? 100 : 0}%" ${i === v.i ? 'id="sv-cur"' : ''}></b></i>`).join('')}</div>
    <div class="sv-head"><a href="#profil:${esc(s.person)}" data-act="sv-prof" aria-label="Profil von ${nm(s.person)}">${avatar(s.person, 34)}</a><span style="flex:1;display:flex;flex-direction:column;line-height:1.2"><a href="#profil:${esc(s.person)}" data-act="sv-prof" style="font-weight:700;color:#fff;text-decoration:none;align-self:flex-start">${nm(s.person)}</a><span class="mono small" style="opacity:.8">${relDay(s.created)}, ${fmtTime(s.created)}</span></span><button class="tool" data-act="sv-close" aria-label="Schließen">${ICON.x}</button></div>
    <div class="sv-bot" id="sv-bot">
      <div class="sv-emo glass">${SPOT_EMOJI.map(m => `<button type="button" data-act="sv-react" data-v="${m}" aria-label="Reagieren mit ${m}" ${st().spotMyReact[s.id] === m ? 'class="on"' : ''}>${m}</button>`).join('')}<i aria-hidden="true"></i><button type="button" class="sv-more ${st().spotMyReact[s.id] && !SPOT_EMOJI.includes(st().spotMyReact[s.id]) ? 'on' : ''}" data-act="sv-compose" data-v="emoji" aria-label="Mit einem anderen Emoji reagieren">${st().spotMyReact[s.id] && !SPOT_EMOJI.includes(st().spotMyReact[s.id]) ? `<span class="emo1">${esc(st().spotMyReact[s.id])}</span>` : ICON.emoplus}</button></div>
      <span style="flex:1"></span>
      <button type="button" class="sv-reply glass" data-act="sv-compose" data-v="text" aria-label="Antwort an ${nm(s.person)} schreiben">${ICON.chat.replace('width="20" height="20"', 'width="22" height="22"')}</button>
    </div>
    <form class="sv-compose" id="sv-compose" hidden novalidate>
      <span class="small" id="sv-c-hint"></span>
      <div class="sv-c-row"><button type="button" class="sv-c-x" data-act="sv-c-x" aria-label="Abbrechen">${ICON.x}</button><textarea class="sv-c-in" id="sv-in" rows="1" autocomplete="off"></textarea><button class="sv-c-send" type="submit" aria-label="Senden">${ICON.send}</button></div>
    </form>
  </div>`;
}
function viewerShow() {
  const v = SPOT.view; if (!v) return;
  const s = v.list[v.i];
  if (!spotSeenBy(s.id, cfg.me) && !v.list[v.i]._seen) { v.list[v.i]._seen = true; addEvent('spot_seen', { spot: s.id, owner: s.person }, `Spot von ${s.person} gesehen`); }
  v.el = 0; v.t0 = performance.now();
  cancelAnimationFrame(v.raf);
  const tick = now => {
    if (!SPOT.view || view !== 'spots') return;
    if (!v.paused) { v.el += now - v.t0; }
    v.t0 = now;
    const b = $('#sv-cur'); if (b) b.style.width = Math.min(100, v.el / SPOT_SHOW * 100) + '%';
    if (v.el >= SPOT_SHOW) { viewerNext(); return; }
    v.raf = requestAnimationFrame(tick);
  };
  v.raf = requestAnimationFrame(tick);
}
function viewerNext() {
  const v = SPOT.view; if (!v) return;
  if (v.i >= v.list.length - 1) { closeViewer(); return; }
  v.i++; render();
}
function closeViewer() {
  const v = SPOT.view; if (v) cancelAnimationFrame(v.raf);
  SPOT.view = null; location.hash = (v && v.back) || '#start';
  loadSpots().then(() => { if (view === 'start') safeRender(); });
}
// Antwort oder anderes Emoji eingeben: Spot pausiert, Eingabe sitzt über der Tastatur
function svCompose(mode) {
  const v = SPOT.view; if (!v) return; const s = v.list[v.i];
  const f = $('#sv-compose'), inp = $('#sv-in'); if (!f || !inp) return;
  v.paused = true; v.compose = mode;
  f.hidden = false; $('#sv-bot').hidden = true;
  inp.value = ''; inp.maxLength = mode === 'emoji' ? 16 : 1000; inp.style.height = '';
  inp.setAttribute('enterkeyhint', mode === 'emoji' ? 'send' : 'enter');
  inp.placeholder = mode === 'emoji' ? 'Emoji' : `Antwort an ${pname(s.person)}`;
  inp.setAttribute('aria-label', mode === 'emoji' ? 'Emoji als Reaktion' : `Antwort an ${pname(s.person)}`);
  inp.classList.toggle('emo', mode === 'emoji');
  $('#sv-c-hint').textContent = mode === 'emoji' ? 'Tippe ein Emoji, auf der Tastatur über 😀 oder 🌐.' : `Antwort an ${pname(s.person)} · landet im Chat mit dem Spot`;
  inp.focus();
}
function svComposeEnd() {
  const v = SPOT.view; if (!v) return;
  v.compose = null; v.paused = false;
  const f = $('#sv-compose'); if (f) f.hidden = true; const b = $('#sv-bot'); if (b) b.hidden = false;
  const i = $('#sv-in'); if (i) i.blur();
}
function svSubmit() {
  const v = SPOT.view; if (!v || !v.compose) return; const s = v.list[v.i];
  const val = ($('#sv-in').value || '').trim(); if (!val) { svComposeEnd(); return; }
  if (v.compose === 'emoji') {
    const segs = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter('de', { granularity: 'grapheme' }).segment(val)].map(x => x.segment) : [val];
    const em = segs.find(isEmoji);
    if (!em) { toast('Bitte ein Emoji eingeben'); return; }
    spotReact(s, em);
  } else {
    chatSend(s.person, val, { spot: s.id, spotOwner: s.person });
    toast(`Antwort an ${pname(s.person)} geschickt`);
  }
  svComposeEnd();
}
function spotReact(s, em) {
  const cur = st().spotMyReact[s.id];
  const next = cur === em ? '' : em;
  addEvent('spot_react', { spot: s.id, owner: s.person, emoji: next }, next ? `Reaktion ${next} auf Spot von ${s.person}` : `Reaktion auf Spot von ${s.person} zurückgenommen`);
  document.querySelectorAll('.sv-emo button[data-act="sv-react"]').forEach(b => b.classList.toggle('on', !!next && b.dataset.v === next));
  const more = $('.sv-more'); if (more) { const custom = next && !SPOT_EMOJI.includes(next); more.classList.toggle('on', !!custom); more.innerHTML = custom ? `<span class="emo1">${esc(next)}</span>` : ICON.emoplus; }
  toast(next ? `${next} an ${pname(s.person)} geschickt` : 'Reaktion zurückgenommen');
}
function svDown(ev) {
  const v = SPOT.view; if (!v) return;
  // beim Schreiben: Tippen aufs Bild schließt nur die Tastatur, der Text bleibt (Abbrechen über ×)
  if (v.compose) { if (!ev.target.closest('.sv-compose')) { const i = $('#sv-in'); if (i) i.blur(); } return; }
  if (ev.target.closest('.sv-bot, .sv-head, .sv-compose')) return;
  v.down = { x: ev.clientX, y: ev.clientY, t: Date.now() };
  v.holdT = setTimeout(() => { if (v.down) v.paused = true; }, 220);
}
function svUp(ev) {
  const v = SPOT.view; if (!v || !v.down) return;
  clearTimeout(v.holdT);
  const d = v.down; v.down = null;
  const dy = ev.clientY - d.y, dx = ev.clientX - d.x;
  if (dy > 80 && Math.abs(dy) > Math.abs(dx)) { closeViewer(); return; }
  if (v.paused) { v.paused = false; return; }
  if (Date.now() - d.t < 300 && Math.abs(dx) < 12 && Math.abs(dy) < 12) viewerNext();
}

/* ---------- Galerie ---------- */
function galleryHTML() {
  const g = SPOT.gallery.slice().reverse();
  const saved = LS.get('gal.key.' + cfg.me, null);
  return `<div class="sec-title"><h2>Meine Spots</h2><span class="mono muted small">${g.length} ${g.length === 1 ? 'Spot' : 'Spots'}</span></div>
    ${g.length ? `<div class="sgrid">${g.map(x => `<a href="#spot-bild:${encodeURIComponent(x.id)}"><img src="${spotUrl(x)}" alt="Spot vom ${fmtDate(x.created)}" loading="lazy">${reactBadges(x.id)}</a>`).join('')}</div>` : `<section class="card"><div class="empty">Noch keine Spots. Über die Kamera ganz links in der Leiste machst du deinen ersten.</div></section>`}
    <span class="small muted">${saved ? 'Nur deine eigenen Spots. Gesichert mit deinem Vault-Schlüssel, nach einem Handywechsel kommen sie mit zurück.' : 'Nur deine eigenen Spots. Öffne einmal den Vault, dann werden sie mitgesichert.'}</span>`;
}
function viewSpotImage(id) {
  const g = SPOT.gallery.find(x => x.id === id);
  if (!g) return `<div class="sv"><div class="sv-head"><a class="tool" href="#profil">${ICON.left}</a></div><div class="empty" style="margin-top:120px">Spot nicht gefunden.</div></div>`;
  return `<div class="sv">
    <img class="sv-img" src="${spotUrl(g)}" alt="Spot vom ${fmtDate(g.created)}">
    <div class="sv-head" style="top:calc(var(--sat) + 14px)"><a class="tool" href="${SPOT.back || '#profil'}" aria-label="Zurück">${ICON.left}</a><span style="flex:1;text-align:center"><span class="mono small sv-chip">${fmtDate(g.created)} · ${fmtTime(g.created)}</span></span><span style="width:44px"></span></div>
    ${SPOT.galDel === id ? '' : `<div class="sv-reacts" aria-label="Reaktionen">${spotReactions(id).map(reactBubble).join('')}</div>`}
    <div class="sv-act">${SPOT.galDel === id
      ? `<div class="confirm glass" style="width:100%"><b>Spot löschen?</b><span class="small muted">Er verschwindet aus deiner Galerie${Date.now() - new Date(g.created) < SPOT_MAX ? ' und, falls noch sichtbar, bei deinen Buddys' : ''}.</span><div class="btnrow"><button class="btn small danger" data-act="sg-del-yes" data-id="${esc(id)}">Löschen</button><button class="btn small ghost" data-act="sg-del-no">Abbrechen</button></div></div>`
      : `<button class="btn primary" data-act="sg-save" data-id="${esc(id)}" style="flex:1">${ICON.dl} In Fotos sichern</button><button class="btn danger" data-act="sg-del" data-id="${esc(id)}" style="width:50px;padding:0" aria-label="Löschen">${ICON.x}</button>`}</div>
  </div>`;
}
async function saveSpotToPhotos(id, withReacts) {
  const g = SPOT.gallery.find(x => x.id === id); if (!g) return;
  const name = `spot-${dateKey(g.created)}-${fmtTime(g.created).replace(':', '')}${withReacts ? '-reaktionen' : ''}.jpg`;
  let data = g.img;
  if (withReacts) { try { data = await spotWithReactions(g); } catch (e) { toast('Reaktionen ließen sich nicht einzeichnen, sichere nur das Foto'); data = g.img; } }
  const file = new File([data], name, { type: 'image/jpeg' });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = data === g.img ? spotUrl(g) : URL.createObjectURL(data); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
async function deleteSpot(id, back = '#profil') {
  const g = SPOT.gallery.find(x => x.id === id); if (!g) return;
  await SDB.del('gallery', id);
  if (g.shared) { const t = LS.get('spot.tomb.' + cfg.me, []); t.push(id); LS.set('spot.tomb.' + cfg.me, t); }
  if (g.up) { const t = LS.get('gal.tomb.' + cfg.me, []); t.push(id); LS.set('gal.tomb.' + cfg.me, t); }
  if (SPOT.urls[id]) { URL.revokeObjectURL(SPOT.urls[id]); delete SPOT.urls[id]; }
  await loadSpots(); SPOT.galDel = null; toast('Spot gelöscht'); if (location.hash !== back) location.hash = back; else render();
  spotSync(); gallerySync();
}

/* ---------- Oberfläche ---------- */
let otherDayAsk = false;
let view = '', verlaufTab = 'aktiv', notesFilter = 'Alle', builder = null, resetAsk = false, logoutAsk = false, pendingRender = false, LOGOUT_MANUAL = false;
const cal = { y: new Date().getFullYear(), m: new Date().getMonth(), sel: todayStr() };

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2800);
}
function bellBtn(id = 'bell') {
  const n = openCount();
  return `<a class="iconbtn" id="${id}" href="#glocke" aria-label="Planänderungen${n ? ', ' + n + ' neu' : ''}">${ICON.bell}${n ? `<span class="badge">${n}</span>` : ''}</a>`;
}
const gearBtn = () => `<a class="iconbtn" href="#einstellungen" aria-label="Einstellungen">${ICON.gear}</a>`;
/* 3.9.9.5 Zurück-Weg (Manu 22.12.): Stapel der Seiten, von denen man gekommen ist. Zurück und Fertig führen immer zur Seite,
   auf der der Knopf gedrückt wurde, auch über mehrere Ebenen. Grundscreens (Tabs + laufendes Training) leeren den Stapel,
   eine Seite, die schon im Stapel liegt, schneidet ihn bis dorthin ab (keine Schleifen). Nach einem Neustart ist der Stapel
   leer, dann gilt das feste Ziel der Seite (übergeordnete Seite); ab dort baut er sich wieder auf. */
let NAV = [], NAV_H = '', NAV_POP = false, NAV_BACK = false;
const navBase = h => { const n = h.split(':')[0]; return ['start', 'verlauf', 'plan', 'buddies', 'kamera', 'training'].includes(n) || h === 'profil' || h === 'profil:' + cfg.me; };
function navStep(h) {
  NAV_POP = false;
  if (h === NAV_H) return;
  const prev = NAV_H, back = NAV_BACK; NAV_H = h; NAV_BACK = false;
  if (navBase(h)) { NAV_POP = NAV[NAV.length - 1] === h; NAV = []; return; }
  const i = NAV.lastIndexOf(h);
  if (i >= 0) { NAV = NAV.slice(0, i); NAV_POP = true; return; }
  if (prev && !back) NAV.push(prev);   // Zurück über das feste Ziel (Stapel leer) legt nichts ab, sonst pendelt man
}
const navBackTo = fb => (NAV.length ? NAV[NAV.length - 1] : fb);
const navBack = fb => { NAV_BACK = true; location.hash = '#' + navBackTo(fb); };
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('a[data-back]')) NAV_BACK = true; }, true);
const backBtn = (to, label = 'Zurück') => `<a class="iconbtn" data-back href="#${esc(navBackTo(to))}" aria-label="${label}">${ICON.left}</a>`;
function head(title, big = true) { return `<header class="head" id="head"><div class="brand ${big ? 'big' : ''}">${title}</div>${chatBtn()}${bellBtn()}</header>`; }
const subhead = (backTo = 'start', right = '') => `<header class="head" id="head">${backBtn(backTo)}<div class="brand"></div>${right}</header>`;
function tabbar(active) {
  const t = (id, label, icon) => `<a href="#${id}" ${active === id ? 'aria-current="page"' : ''}>${icon}<span>${label}</span></a>`;
  return `<nav class="tabbar glass" aria-label="Navigation">${t('kamera', 'Kamera', ICON.cam)}${t('start', 'Start', ICON.home)}${t('verlauf', 'Verlauf', ICON.chart)}${t('plan', 'Plan', ICON.list)}${t('buddies', 'Buddies', ICON.users + (socialCount() ? `<span class="badge">${socialCount()}</span>` : ''))}${t('profil', 'Profil', avatar(cfg.me, 24))}</nav>`;
}

// 3.9.9.5: Sync zeichnet die Seite nicht neu, solange ein Finger aufliegt oder gerade getippt wurde – sonst ersetzt iOS den Knopf zwischen Berühren und Klick, und der Tipp geht verloren (Scheiben in den Einstellungen)
let TAP = { down: false, t: 0, wait: 0 };
document.addEventListener('pointerdown', () => { TAP.down = true; TAP.t = Date.now(); }, true);
['pointerup', 'pointercancel'].forEach(k => document.addEventListener(k, () => { TAP.down = false; TAP.t = Date.now(); }, true));
function safeRender() {
  if (TAP.down || Date.now() - TAP.t < 450) { clearTimeout(TAP.wait); TAP.wait = setTimeout(safeRender, 500); return; }
  const a = document.activeElement;
  if (a && $('#app').contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { pendingRender = true; if (view === 'training') refreshTraining(); return; }
  if (view === 'training' && draft) { refreshTraining(); return; }
  if (view.startsWith('vault')) return; // Vault nicht durch Sync neu zeichnen
  if (['spot', 'spots', 'kamera', 'spot-bild'].includes(view)) return; // Kamera, Editor und Ansehen nicht unterbrechen
  render();
}
document.addEventListener('focusout', () => setTimeout(() => {
  if (!pendingRender) return;
  const a = document.activeElement;
  if (a && $('#app').contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  pendingRender = false; if (view === 'training' && draft) refreshTraining(); else if (!view.startsWith('vault')) render();
}, 50));

function exerciseDay(id, k = curPlan()) { const p = planOf(cfg.me, k); return PD(p).find(d => p[d].exercises.some(x => x.id === id)) || null; }

/* ---------- Hintergrund: Noise-Verlauf (Mechanik wie die Blender-Nodes) ----------
   Wolken = grobes Gradient-Rauschen, Grain = feines Pixel-Rauschen, gemischt und über eine Rampe
   von Schwarz zur Tagesfarbe eingefärbt. Das Muster hängt nur von der Position ab: Wird die Seite länger,
   werden unten einfach neue Abschnitte (je 512 px) dazugerechnet, die nahtlos anschließen. Bestehende bleiben. */
const BG = (() => {
  const CHUNK = 512;
  const TONES = {
    '': { rgb: [255, 255, 255], str: .3, lo: .56, seed: 5 },
    y: { rgb: [255, 242, 0], str: .68, lo: .56, seed: 11 },
    m: { rgb: [236, 0, 140], str: .8, lo: .56, seed: 23 },
    c: { rgb: [0, 174, 239], str: .8, lo: .56, seed: 37 }
  };
  const GAIN = 4.5, GRAIN = .29, CX = .003, CY = .0024;
  function makeNoise(seed) {
    let s = seed >>> 0 || 1;
    const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 >>> 0) / 4294967296);
    const p = new Uint8Array(512), gx = new Float32Array(256), gy = new Float32Array(256), base = [...Array(256).keys()];
    for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [base[i], base[j]] = [base[j], base[i]]; }
    for (let i = 0; i < 512; i++) p[i] = base[i & 255];
    for (let i = 0; i < 256; i++) { const a = rnd() * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
    const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
    const perlin = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
      const k00 = p[p[X] + Y], k10 = p[p[X + 1] + Y], k01 = p[p[X] + Y + 1], k11 = p[p[X + 1] + Y + 1];
      const n00 = gx[k00] * xf + gy[k00] * yf, n10 = gx[k10] * (xf - 1) + gy[k10] * yf;
      const n01 = gx[k01] * xf + gy[k01] * (yf - 1), n11 = gx[k11] * (xf - 1) + gy[k11] * (yf - 1);
      const u = fade(xf), v = fade(yf), a = n00 + u * (n10 - n00), b = n01 + u * (n11 - n01);
      return a + v * (b - a);
    };
    // zwei Ebenen, auf die Werteverteilung des Entwurfs normiert
    return (x, y) => .553 + (perlin(x, y) + .5 * perlin(x * 2 + 17.3, y * 2 + 5.1) + .037) * .4225;
  }
  const hash = (x, y, seed) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2246822519 | 0); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const sets = {};   // je Farbton: { width, noise, canvases[] }
  let el = null, tone = null, height = 0, queue = false;
  function draw(t, i) {
    const S = sets[t], cfg = TONES[t], w = S.width, cv = document.createElement('canvas');
    cv.width = w; cv.height = CHUNK; cv.style.top = (i * CHUNK) + 'px';
    const ctx = cv.getContext('2d'), img = ctx.createImageData(w, CHUNK), d = img.data;
    const cr = cfg.rgb[0] * cfg.str, cg = cfg.rgb[1] * cfg.str, cb = cfg.rgb[2] * cfg.str, y0 = i * CHUNK;
    for (let y = 0; y < CHUNK; y++) for (let x = 0; x < w; x++) {
      const v = S.noise(x * CX, (y0 + y) * CY) + GRAIN * (hash(x, y0 + y, cfg.seed) - .5);
      let k = (v - cfg.lo) * GAIN; k = k < 0 ? 0 : k > 1 ? 1 : k;
      const o = (y * w + x) * 4; d[o] = cr * k; d[o + 1] = cg * k; d[o + 2] = cb * k; d[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    S.canvases[i] = cv;
  }
  function fill() {
    queue = false;
    if (!el) return;
    const w = Math.max(1, Math.round(el.clientWidth));
    let S = sets[tone];
    if (!S || S.width !== w) S = sets[tone] = { width: w, noise: makeNoise(TONES[tone].seed), canvases: [] };
    const need = Math.ceil(height / CHUNK);
    // zuerst der sichtbare Bereich, dann der Rest, ein Abschnitt pro Bild, damit nichts ruckelt
    const app = $('#app'), first = Math.floor((app ? app.scrollTop : 0) / CHUNK);
    const order = [...Array(need).keys()].sort((a, b) => Math.abs(a - first) - Math.abs(b - first));
    const todo = order.find(i => !S.canvases[i]);
    if (todo !== undefined) { draw(tone, todo); queue = true; requestAnimationFrame(fill); }
    const want = S.canvases.slice(0, need).filter(Boolean);
    if (el.childElementCount !== want.length || [...el.children].some((c, i) => c !== want[i])) el.replaceChildren(...want);
    el.style.height = height + 'px';
  }
  function update(nextTone, nextHeight) {
    return; // Noise-Hintergrund aus
    el = el || $('#bg');
    tone = TONES[nextTone] ? nextTone : '';
    height = Math.ceil(nextHeight);
    if (!queue) { queue = true; requestAnimationFrame(fill); }
  }
  return { update, reset() { for (const k in sets) delete sets[k]; if (el) el.replaceChildren(); update(tone || '', height); } };
})();

/* #app enthält dauerhaft den Hintergrund (#bg) und die Seite (#page). Nur die Seite wird neu gezeichnet,
   der Hintergrund bleibt stehen und wächst mit der Seitenhöhe mit. */
let pageObserver = null;
function setPage(html, tone) {
  const app = $('#app');
  let bg = $('#bg'), page = $('#page');
  if (!bg || !page) {
    app.innerHTML = '<div id="bg" aria-hidden="true"></div><div id="page" class="page"></div>';
    bg = $('#bg'); page = $('#page');
    if ('ResizeObserver' in window) { pageObserver = new ResizeObserver(() => BG.update(document.body.dataset.tone || '', page.offsetHeight)); pageObserver.observe(page); }
  }
  page.innerHTML = html;
  BG.update(tone, page.offsetHeight);
}
/* Glas-Overlays: Bibliothek und Notizen laufen über dem Plan (bzw. Notizen aus dem Training über dem Training) */
const OVL_VIEWS = ['bibliothek', 'notizen'];
function ovlBase(v) { return v === 'bibliothek' ? 'plan' : v === 'notizen' ? (NOTE_FOCUS && NOTE_FOCUS.from === 'training' && draft ? 'training' : 'plan') : v; }
function planPage() { return head('Plan') + `<main class="view">${viewPlan()}</main>` + tabbar('plan'); }
function planTone() { return pkind() === 'crew' && !hasCrew() ? '' : DAY_TONE[builder.day] || ''; }
function ovlWrap(inner, name) { const opening = name !== view && !OVL_VIEWS.includes(view); return `<div class="ovl${opening ? ' in' : ''}"${opening ? ' data-rim-fx' : ''} data-noswipe>${inner.replace(' id="head"', '')}</div>`; }
const SCROLL_MEM = {}; let LAST_H = '';
function render() {
  const app = $('#app');
  if (!cfg.me || ONB.relogin || ONB.post) { document.body.dataset.tone = ''; setPage(viewSetup(), ''); return; }
  if (ACCESS && ACCESS.access === false) { document.body.dataset.tone = ''; ONB.inv = true; setPage(viewInvite(), ''); return; }
  const h = decodeURIComponent(location.hash.slice(1)) || 'start';
  const [name, arg] = h.includes(':') ? [h.slice(0, h.indexOf(':')), h.slice(h.indexOf(':') + 1)] : [h, ''];
  navStep(h);
  if (name !== view) {
    resetAsk = logoutAsk = otherDayAsk = false; if (view.startsWith('vault') && !name.startsWith('vault')) { lockVault(); VAULT.from = null; }
    if (view === 'kamera') stopCamera();
    if (view === 'privatsphaere' && PZS && PZS.reopen) { PZS.reopen = false; if (name === 'start') setTimeout(pauseSheet, 60); else PZS = null; }
    if (view === 'scanner') stopScan();
    if (name === 'crew') CREWV = { edit: false, invite: false, leave: false, rm: null, name: '' };
    if (view === 'spot' && name !== 'spot') closeEditor();
    if (view === 'spots' && name !== 'spots' && SPOT.view) { cancelAnimationFrame(SPOT.view.raf); SPOT.view = null; }
    if (view === 'spot-bild') SPOT.galDel = null;
    if (name === 'spot-bild') SPOT.back = view === 'chat' && CHAT.open ? '#chat:' + encodeURIComponent(CHAT.open) : view === 'start' || view === 'verlauf' ? '#' + view : '#profil';
    if (view === 'chat') { CHAT.open = null; CHAT.reply = null; }
    if (name === 'notizen') { const ex = arg.split(':')[1]; NOTE_FOCUS = ex ? { ex, from: view, t: Date.now(), dim: true } : null; }
  }
  let html, tone = '';
  switch (name) {
    case 'training': if (!draft) { location.hash = '#start'; return; } html = viewTraining(); tone = DAY_TONE[draft.day]; break;
    case 'bearbeiten': if (!edraft) { location.hash = '#verlauf'; return; } html = withEd(viewEdit); tone = DAY_TONE[edraft.day]; break;
    case 'verlauf': html = head('Verlauf') + `<main class="view">${viewVerlauf()}</main>` + tabbar('verlauf'); break;
    case 'plan': html = planPage(); tone = planTone(); break;
    case 'einladungen': html = subhead('einstellungen') + `<main class="view nobar">${ACCESS && ACCESS.admin ? viewInvites() : '<div class="empty">Nur für Admins.</div>'}</main>`; if (name !== view && ACCESS && ACCESS.admin) invLoad(); break;
    case 'privatsphaere': html = subhead(PZS && PZS.reopen ? 'start' : 'einstellungen') + `<main class="view nobar">${viewPrivacy()}</main>`; break;
    case 'daten': html = subhead('einstellungen') + `<main class="view nobar">${viewData()}</main>`; break;
    case 'feedback': html = subhead('einstellungen') + `<main class="view nobar">${viewFeedback()}</main>`; break;
    case 'buddies': html = head('Buddies') + `<main class="view">${viewBuddies()}</main>` + tabbar('buddies'); break;
    case 'crew': html = subhead('buddies') + `<main class="view">${viewCrew()}</main>` + tabbar('buddies'); break;
    case 'scanner': html = viewScanner(); break;
    case 'bibliothek': html = planPage() + ovlWrap(subhead('plan') + `<main class="view">${viewLibrary()}</main>`, name); tone = planTone(); break;
    case 'notizen': {
      const fromTr = NOTE_FOCUS && NOTE_FOCUS.from === 'training' && draft;
      const inner = `<header class="head">${fromTr ? backBtn('training', 'Zurück zum Training') : backBtn('plan')}<div class="brand"></div></header><main class="view">${viewNotes3(arg)}</main>`;
      if (fromTr) { html = viewTraining() + ovlWrap(inner, name); tone = DAY_TONE[draft.day]; } else { html = planPage() + ovlWrap(inner, name); tone = planTone(); }
      break;
    }
    case 'glocke': html = subhead(draft ? 'training' : 'start') + `<main class="view">${viewBell()}</main>` + (draft ? '' : tabbar('')); break;
    case 'einstellungen': html = subhead(draft ? 'training' : 'start') + `<main class="view nobar">${viewSettings()}</main>`; break;
    case 'studio': html = subhead('einstellungen') + `<main class="view nobar">${gearSettings()}</main>`; break;
    case 'ueber': html = subhead('einstellungen') + `<main class="view nobar">${viewAbout()}</main>`; break;
    case 'rechtliches': html = subhead('ueber') + `<main class="view nobar legal">${viewLegal(arg)}</main>`; break;
    case 'gewicht': html = subhead('profil') + `<main class="view">${viewBodyweight()}</main>` + tabbar('profil'); break;
    case 'profil': html = (arg && arg !== cfg.me ? subhead('buddies', PEOPLE.includes(arg) ? `<button class="iconbtn" data-act="bud-menu" data-p="${esc(arg)}" aria-label="Mehr">${ICON.more}</button>` : '') : `<header class="head" id="head"><div class="brand"></div>${gearBtn()}</header>`) + `<main class="view">${viewProfile(arg && PEOPLE.includes(arg) ? arg : cfg.me)}</main>` + tabbar(arg && arg !== cfg.me ? '' : 'profil'); break;
    case 'vault': html = subhead('profil', VAULT.key && VAULT.mode === 'unlock' && !VAULT.showKey ? `<button class="btn small glass" data-act="v-lock" style="border-color:rgba(255,255,255,.3)">${ICON.lock.replace('width="22" height="22"', 'width="16" height="16"')} Sperren</button>` : '') + `<main class="view nobar">${viewVault()}</main>`; break;
    case 'vault-wiederherstellen': html = subhead(vmeta() ? 'einstellungen' : 'vault') + `<main class="view nobar">${viewRestore()}</main>`; break;
    case 'vault-neu': if (!VAULT.key) { location.hash = '#vault'; return; } html = subhead('vault') + `<main class="view nobar">${viewVaultNew()}</main>`; break;
    case 'uebung': html = subhead('verlauf') + `<main class="view">${viewExercise(arg)}</main>` + tabbar('verlauf'); tone = DAY_TONE[exerciseDay(arg)] || ''; break;
    case 'training-log': { html = subhead('verlauf') + `<main class="view">${viewWorkout(arg)}</main>` + tabbar('verlauf'); const w = wById(arg); tone = w ? DAY_TONE[w.data.day] : ''; break; }
    case 'kamera': html = `<main class="view cam-view">${viewCamera()}</main>` + tabbar('kamera'); break;
    case 'spot': if (!SPOT.ed) { location.hash = '#kamera'; return; } html = viewEditor(); break;
    case 'spots': if (!SPOT.view) { openViewer(); return; } html = viewViewer(); break;
    case 'spot-bild': html = viewSpotImage(arg); break;
    case 'chats': html = subhead(draft ? 'training' : 'start') + `<main class="view">${viewChats()}</main>` + tabbar(''); break;
    case 'chat': if (!chatTargets().includes(arg)) { location.hash = '#chats'; return; } html = viewChat(arg); break;
    case 'geschafft': html = viewDone(arg); if (!html) { location.hash = '#start'; return; } setTimeout(doneBarScroll, 0); break;
    default: html = `<header class="head" id="head"><div class="brand built">BUILT</div>${spotRing() || flameCap()}${chatBtn()}${bellBtn()}${gearBtn()}</header><main class="view">${viewStart()}</main>` + tabbar('start');
  }
  document.body.dataset.tone = tone;
  const sameBase = ovlBase(name) === ovlBase(view);
  try { RIM.nav = !sameBase; } catch (e) {}   // Randlicht: echter Seitenwechsel → langsame Überblendung (Overlay öffnen/schließen zählt nicht)
  const oldOvl = name !== view && OVL_VIEWS.includes(view) && !OVL_VIEWS.includes(name) ? $('#page .ovl') : null;
  if (LAST_H && LAST_H !== h) SCROLL_MEM[LAST_H] = { y: app.scrollTop, t: Date.now() };
  LAST_H = h;
  const keepTop = app.scrollTop, ovPrev = name === view ? $('#page .ovl') : null, ovTop = ovPrev ? ovPrev.scrollTop : 0;
  setPage(html, tone);
  if (ovPrev) { const o = $('#page .ovl'); if (o) o.scrollTop = ovTop; }   // Overlay behält beim Neuaufbau seine Scroll-Position
  if (oldOvl && sameBase) { oldOvl.classList.remove('in'); oldOvl.classList.add('out'); oldOvl.querySelectorAll('[id]').forEach(e => e.removeAttribute('id')); oldOvl.setAttribute('data-rim-skip', ''); app.appendChild(oldOvl); setTimeout(() => oldOvl.remove(), 240); }
  if (name !== view) {
    const mem = SCROLL_MEM[h];   // 3.9.8: zurück auf eine Seite → dort weiter, wo man war (10 Min. gemerkt)
    app.scrollTop = sameBase ? keepTop : mem && (NAV_POP || Date.now() - mem.t < 6e5) ? mem.y : 0;
    view = name;
    if (name === 'notizen' && NOTE_FOCUS) { const c = document.getElementById('nc-' + NOTE_FOCUS.ex); if (c) { c.scrollIntoView({ block: 'center' }); NOTE_FOCUS.t = Date.now(); } }
    if (name === 'scanner') startScan();
    trackView(name || 'start');
    if (name === 'vault' && healthDeclined() && !VAULT.restore) { history.replaceState(null, '', '#profil'); render(); healthSheet(() => { location.hash = '#vault'; }, 'vault'); return; }
    if (name === 'vault-neu' && !hasConsent('health')) { history.replaceState(null, '', '#vault'); render(); healthSheet(() => { location.hash = '#vault-neu'; }, 'vault'); return; }
    if ((name === 'start' || name === '') && !draft && !LS.get('stats.asked', false) && CONSENTS.analytics === undefined && st().workouts.some(w => w.person === cfg.me && Date.now() - new Date(w.ts) < 864e5)) setTimeout(statsSheet, 600);
  }
  tabSlideIn();
  pendingRender = false;
  onScroll();
  if (name === 'vault') fillVaultImages();
  if (name === 'training' && TIMER) tmrTick();
  if (name === 'training') restTick();
  if (name === 'kamera') { const v = $('#cam-v'); if (SPOT.stream && v) { v.srcObject = SPOT.stream; v.classList.toggle('mirror', SPOT.facing === 'user'); v.play().catch(() => {}); } else startCamera(); }
  if (name === 'spot') layoutEditor();
  if (name === 'spots') viewerShow();
  if (name === 'chat') { chatMarkRead(arg); app.scrollTop = app.scrollHeight; }
  document.body.classList.toggle('fullbleed', ['kamera', 'spot', 'spots', 'spot-bild', 'geschafft'].includes(name));
}
// Spot-Symbol: Profilbild des Senders mit dem ältesten ungesehenen Spot, ab zwei Spots mit Zähler
function spotRing() {
  const u = unseenSpots(); if (!u.length) return '';
  const first = u[0], col = first.meta && first.meta.day ? TONE_HEX[DAY_TONE[first.meta.day]] : TONE_HEX.m;
  const who = [...new Set(u.map(x => x.person))];
  return `<button class="spotring" data-act="spot-open" style="--ring:${col}" aria-label="${u.length} ${u.length === 1 ? 'neuer Spot' : 'neue Spots'} von ${esc(who.join(' und '))}"><span class="ring-in">${avatar(first.person, 28)}</span>${u.length > 1 ? `<span class="badge">${u.length}</span>` : ''}</button>`;
}
// Ohne ungesehene Spots sitzt an derselben Stelle die Flammen-Kapsel: Wochenflamme und eigener Streak, führt zur Flammen-Liste
function flameCap() {
  const n = flameStats(cfg.me).streak;
  return `<button class="fcap glass" data-act="to-flames" aria-label="Dein Wochenstreak: ${n} ${n === 1 ? 'Woche' : 'Wochen'}. Zu den Flammen">${flameImg(cfg.me)}<b>${n}</b></button>`;
}
function onScroll() { const h = $('#head'); if (h) h.classList.toggle('scrolled', $('#app').scrollTop > 4); const ov = $('#page .ovl'); if (ov) { const oh = ov.querySelector('.head'); if (oh) oh.classList.toggle('scrolled', ov.scrollTop > 4); } const sh = $('.sheet.full'); if (sh) sh.classList.toggle('scrolled', sh.scrollTop > 40); }
document.addEventListener('scroll', onScroll, { passive: true, capture: true });
/* Echte Bildschirmhöhe: Als App vom Home-Bildschirm meldet iOS teils eine zu kleine Höhe, dann entstünde unten ein Balken. */
function setHeight() {
  let h = window.innerHeight;
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (standalone && window.top === window && /iPhone|iPad|iPod/.test(navigator.userAgent)) h = Math.max(h, matchMedia('(orientation: portrait)').matches ? screen.height : screen.width);
  document.documentElement.style.setProperty('--H', h + 'px');
}
setHeight();
window.addEventListener('resize', setHeight);
let bgW = innerWidth; window.addEventListener('resize', () => { if (innerWidth !== bgW) { bgW = innerWidth; BG.reset(); } });
window.addEventListener('orientationchange', () => setTimeout(setHeight, 300));

/* ---------- Start ---------- */
function syncLine() {
  const waiting = pending.filter(p => !seenIds.has(p.id)).length;
  if (!cfg.url) return `<div class="syncline"><i class="sdot off"></i><span>Ohne Sync – Einträge bleiben nur auf diesem Handy.</span><a class="linkbtn" href="#einstellungen">Einrichten</a></div>`;
  const old = scriptVersion != null && scriptVersion < SCRIPT_MIN;
  const txt = old ? 'Google-Skript bitte aktualisieren (siehe Anleitung)' :
    syncError && waiting ? `${waiting} ${waiting === 1 ? 'Eintrag wartet' : 'Einträge warten'} auf Sync` :
    waiting ? `${waiting} ${waiting === 1 ? 'Eintrag wird' : 'Einträge werden'} gesendet …` :
    lastSync ? `Synchronisiert ${relDay(lastSync)}, ${fmtTime(lastSync)}` : 'Noch nicht synchronisiert';
  return `<div class="syncline"><i class="sdot ${waiting || old ? 'wait' : ''}"></i><span>${txt}</span><button class="linkbtn" data-act="sync">${ICON.sync} Sync</button></div>`;
}
let startKind = null;   // auf dem Start gewählter Plan, null = der zuletzt genutzte
const skind = () => (draft ? draft.plan || 'crew' : hasCrew() ? startKind || curPlan() : 'mine');
// 3.11.1: ein abgebrochenes Training sperrt den Tag nicht mehr
const todayWorkouts = () => st().workouts.filter(w => w.person === cfg.me && dateKey(w.ts) === todayStr());
const todayCa = () => st().extras.some(w => w.person === cfg.me && dateKey(w.ts) === todayStr());
const todayWorkout = () => { const a = todayWorkouts(); return a.find(w => !w.abort) || a[a.length - 1]; };
function viewStart() {
  const s = st(), me = cfg.me, other = partner(), sk = skind();
  const nd = nextDay(me, sk), plan = planOf(me, sk)[nd] || EMPTY_DAY, done = !draft && todayWorkout();
  const dl_ = deloadState(me);
  const nSets = plan.exercises.reduce((a, x) => a + (+x.sets || 0), 0);
  const lastDoneOf = d => s.workouts.concat(s.extras).filter(w => w.person === me && w.data.day === d && (w.data.plan || 'crew') === sk).sort((a, b) => (a.ts < b.ts ? -1 : 1)).pop();
  const lastDone = lastDoneOf(nd);
  const wd = new Date().toLocaleDateString('de-DE', { weekday: 'long' });
  // Rotation: der nächste Tag steht links, danach die Reihenfolge des Plans, der zuletzt trainierte am Ende
  const rdays = pdays(me, sk), ri = Math.max(0, rdays.indexOf(draft && !draft.extra ? draft.day : nd)), rorder = rdays.slice(ri).concat(rdays.slice(0, ri));
  const rot = rorder.map(d => {
    const isNext = d === (draft && !draft.extra ? draft.day : nd);
    const l = lastDoneOf(d);
    const label = isNext ? (draft && !draft.extra ? 'läuft' : 'als Nächstes') : l ? 'zuletzt ' + new Date(l.ts).toLocaleDateString('de-DE', { weekday: 'short' }) : '–';
    return `<div class="rot glass t-${DAY_TONE[d]} ${isNext ? 'next' : ''}"><b><i class="dot t-${DAY_TONE[d]}"></i>${esc(dl(d, me, sk))}</b><span>${label}</span></div>`;
  }).join('');
  const ap = !draft && !done ? pauseOn(me, todayStr()) : null, upc = pausesOf(me).find(x => x.to >= todayStr());
  const pzBtn = on => `<button class="btn pzbtn ${on ? 'on' : 'ghost'}" data-act="pause-open" aria-label="${on ? 'Pause bearbeiten' : 'Pause eintragen'}">${ICON.hourglass}</button>`;
  let main;
  if (ap) {
    const r = pzReason(ap), left = dayNum(ap.to) - dayNum(todayStr()) + 1;
    const rest = left <= 1 ? 'Heute ist dein letzter Pausentag.' : `Noch ${left} Tage Pause.`;
    const txt = ap.reason === 'urlaub' && r ? 'Genieß die freien Tage. Deine Flamme wartet auf dich.' : `${rest} Dein Wochenziel ist angepasst, deine Flamme bleibt.`;
    main = `<div class="eyebrow">Pause${r ? ' · ' + r.label : ''} · bis ${pzDate(ap.to)}</div>
      <h1 class="kurz" style="color:${TONE_HEX[DAY_TONE[nd]]};opacity:.35">${esc(dl(nd, me, sk))}</h1><div class="title" style="color:var(--dim)">${esc(plan.title)} · danach als Nächstes</div>
      <section class="card glass pzcard"><span class="pz-ic">${ICON[r ? r.icon : 'hourglass']}</span><span style="display:flex;flex-direction:column;gap:2px"><b>${r ? r.title : 'Deine Pause läuft'}</b><span class="small muted">${txt}</span></span></section>
      <div class="btnrow" style="padding-top:8px"><button class="btn ghost" data-act="start">Doch trainieren</button>${pzBtn(true)}</div>`;
  } else if (draft) {
    main = `<div class="eyebrow">Training läuft${draft.deload ? ' · Deload' : ''}</div>
      <h1 class="kurz" style="color:${TONE_HEX[DAY_TONE[draft.day]]}">${esc(dlDraft())}</h1><div class="title">${esc(draft.title)}</div>
      <div class="mono muted small">begonnen ${relDay(draft.start)} um ${fmtTime(draft.start)}</div>
      <div class="btnrow" style="padding-top:8px"><a class="btn primary" href="#training">Training fortsetzen</a></div>`;
  } else if (done && done.abort && planOf(me, sk)[done.data.day]) {
    const d = done.data.day;
    main = `<div class="eyebrow">Heute abgebrochen · ${done.abort.done} von ${done.abort.plan} Sätzen</div>
      <h1 class="kurz" style="color:${TONE_HEX[DAY_TONE[d]]}">${esc(dl(d, me, sk))}</h1><div class="title">${esc(planOf(me, sk)[d].title)}</div>
      <div class="btnrow" style="padding-top:8px"><button class="btn primary" data-act="start-day" data-v="${d}">Noch einmal starten</button></div>
      <a class="lnk" style="align-self:flex-start" href="#training-log:${encodeURIComponent(done.id)}">Abgebrochenes Training ansehen</a>`;
  } else if (done) {
    main = `<div class="eyebrow">Heute schon trainiert · ${esc(dl(done.data.day, me, done.data.plan))}</div>
      <h1 class="kurz" style="color:${TONE_HEX[DAY_TONE[nd]]}">${esc(dl(nd, me, sk))}</h1><div class="title">${esc(plan.title)}</div>
      <div class="mono muted small">Als Nächstes · ab morgen</div>
      ${caOnly(done) || !caDevs().length ? `<span class="small muted">Ein Training pro Tag. Gönn deinen Muskeln die Pause, sie wachsen in der Regeneration.</span>
      <div class="btnrow" style="padding-top:8px"><a class="btn" href="#training-log:${encodeURIComponent(done.id)}">Heutiges Training ansehen</a></div>`
    : `<div class="btnrow duo" style="padding-top:8px"><button class="btn donebtn" disabled aria-label="${esc(wlabel(done))} heute abgeschlossen">${esc(wlabel(done))}${ICON.check}</button>${todayCa() ? `<button class="btn donebtn" disabled aria-label="Cardio heute abgeschlossen">Cardio${ICON.check}</button>` : '<button class="btn primary" data-act="ca-open">Cardio starten</button>'}</div>
      <a class="lnk" style="align-self:flex-start" href="#training-log:${encodeURIComponent(done.id)}">Heutiges Training ansehen</a>`}`;
  } else {
    main = `<div class="eyebrow">${dl_.active ? `Deload · Teil ${dl_.part} von 3` : `Als Nächstes · ${wd}`}</div>
      <h1 class="kurz" style="color:${TONE_HEX[DAY_TONE[nd]]}">${esc(dl(nd, me, sk))}</h1><div class="title">${esc(plan.title)}</div>
      <div class="mono muted small">${caDay(plan) ? plan.exercises.map(x => `${esc(x.name)} ${x.min}–${x.max} Min.`).join(' · ') : `${plan.exercises.length} Übungen · ${dl_.active ? `${plan.exercises.reduce((a, x) => a + Math.ceil((+x.sets || 1) / 2), 0)} Sätze (halbiert)` : `${nSets} Sätze`}`}${lastDone ? ` · zuletzt ${relDay(lastDone.ts)}` : ''}</div>
      ${sk !== 'mine' ? vorBlock(nd, false) : ''}
      ${regenHint(nd)}
      ${gapCard(me)}${dl_.active ? (`<div class="deload"><b>Deload-Woche</b><span class="muted">${esc(dl_.reason)}. Gewicht −10 %, halbe Sätze, Wiederholungen am unteren Ende. Danach geht es mit deinen bisherigen Gewichten weiter.</span></div>`) : ''}
      <div class="btnrow" style="padding-top:8px">
        <button class="btn primary" data-act="start">${dl_.active ? 'Training mit Deload starten' : caDay(plan) ? 'Cardio starten' : 'Training starten'}</button>${pzBtn(!!upc)}
      </div>
      ${dl_.active ? '<button class="btn ghost" data-act="start-normal">Heute normal trainieren</button>' : ''}
      ${otherDayAsk ? `<div class="confirm"><div><b>Welchen Tag trainierst du heute?</b><br><span class="small muted">Deine Rotation geht danach ab diesem Tag weiter.</span></div>
        <div class="excwarn">${ICON.warn}<span>Nur als Ausnahme: Häufiges Auslassen stört die Rotation und fördert muskuläres Ungleichgewicht.</span></div>
        <div class="chips scroll dpick" role="group" aria-label="Tag wählen">${pdays(me, sk).filter(d => d !== nd).map(d => `<button class="dchip" data-act="start-day" data-v="${d}"><i style="background:${TONE_HEX[DAY_TONE[d]]}"></i>${esc(dl(d, me, sk))}</button>`).join('')}</div>
        ${pdays(me, sk).filter(d => d !== nd).map(d => regenHint(d, true)).join('')}
        <button class="btn small ghost" data-act="other-no">Abbrechen</button></div>` : ''}
      ${otherDayAsk ? '' : `<button class="lnk" data-act="other-day" style="align-self:flex-start">Anderen Tag trainieren</button>`}`;
  }
  const install = !(navigator.standalone || matchMedia('(display-mode: standalone)').matches) && /iPhone|iPad/.test(navigator.userAgent)
    ? `<div class="install glass">Tipp: Tippe in Safari auf <b>Teilen</b> und dann <b>Zum Home-Bildschirm</b>. Dann läuft die App wie eine normale App und auch offline.</div>` : '';
  // Neuigkeiten: die letzten drei Ereignisse der vergangenen 7 Tage, Neues oben. Alles Weitere über „Alle“ im Verlauf.
  const week = s.feed.filter(e => Date.now() - new Date(e.ts) < 7 * 864e5), feed = week.slice(0, 3);
  const kseg = hasCrew() && !draft ? `<div class="seg" role="group" aria-label="Plan"><button data-act="skind" data-v="mine" aria-pressed="${sk === 'mine'}">Mein Plan</button><button data-act="skind" data-v="crew" aria-pressed="${sk === 'crew'}">Crew-Plan</button></div>` : '';
  return `${install}${kseg}
    <section class="hero">${main}</section>${pkCard()}
    <div class="rotation${rorder.length > 3 ? ' scroll' : ''}" aria-label="Deine Rotation">${rot}</div>
    ${syncLine()}
    <div class="sec-title"><h2>Neuigkeiten${week.length > 3 ? ` <span class="mono muted sec-n">3 von ${week.length}</span>` : ''}</h2>${s.feed.length ? '<a href="#verlauf">Alle</a>' : ''}</div>
    <section class="card" style="padding:4px 16px">${feed.length ? `<div class="feed">${feed.map(feedItem).join('')}</div>` : (s.feed.length ? '<div class="empty">Diese Woche noch nichts Neues. Alles Ältere findest du im Verlauf.</div>' : '<div class="empty">Hier erscheinen eure Trainings, Steigerungen und Skips.</div>')}</section>
    ${hubCard()}
    ${progressCard()}
    ${flameList()}`;
}
/* Sheet „Pause eintragen“: Grund, Zeitraum (Schnellauswahl oder Kalender), Teilen */
let PZS = null;
const sundayOf = s => addDays(s, (7 - new Date(s + 'T12:00').getDay()) % 7);
function pauseOpen() {
  const t = todayStr(), cur = pausesOf(cfg.me).find(x => x.to >= t);
  PZS = cur ? { pid: cur.pid, from: cur.from, to: cur.to, reason: '', quick: '', step: 0, m: cur.from.slice(0, 7), edit: true, min0: cur.from }
    : { from: t, to: sundayOf(t), reason: '', quick: 'sonntag', step: 0, m: t.slice(0, 7) };
  pauseSheet();
}
function pauseSheet() {
  if (!PZS) return;
  const z = PZS, t = todayStr(), min = [dateKey(weekOf(Date.now())), z.min0 || t].sort()[0], max = addDays(t, 120);
  const R = null, ask = false;
  const pill = (act, v, on, label, icon) => `<button class="pzpill${on ? ' on' : ''}" data-act="${act}" data-v="${v}" aria-pressed="${on}">${icon ? ICON[icon] : ''}${label}</button>`;
  const quick = [['heute', 'Nur heute'], ['sonntag', 'Bis Sonntag'], ['drei', '3 Tage']].map(([k, l]) => pill('pz-quick', k, z.quick === k, l)).join('');
  const [y, mo] = z.m.split('-').map(Number), first = new Date(y, mo - 1, 1), off = (first.getDay() + 6) % 7, n = new Date(y, mo, 0).getDate();
  let cells = '';
  for (let i = 0; i < off; i++) cells += '<span></span>';
  for (let d = 1; d <= n; d++) {
    const k = `${z.m}-${pad2(d)}`, dis = k < min || k > max, end = k === z.from || k === z.to, inr = k > z.from && k < z.to;
    cells += `<button class="pzd${dis ? ' off' : end ? ' end' : inr ? ' in' : ''}${k === t ? ' today' : ''}" data-act="pz-day" data-v="${k}" ${dis ? 'disabled' : ''} aria-pressed="${end || inr}">${d}</button>`;
  }
  const title = first.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const days = dayNum(z.to) - dayNum(z.from) + 1, rl = R && !ask ? R.label : '';
  const summary = `${pzDate(z.from)}${z.from !== z.to ? ' – ' + pzDate(z.to) : ''} · ${days} ${days === 1 ? 'Tag' : 'Tage'}${rl ? ' · ' + rl : ''}`;
  const sh = sharePause();
  sheet(`<div class="rowbetween" style="align-items:center"><h2>${z.edit ? 'Pause bearbeiten' : 'Pause eintragen'}</h2><button class="iconbtn glass" data-act="mclose" aria-label="Schließen">${ICON.x}</button></div>
    <div class="pzsec"><span class="eyebrow">Zeitraum</span><div class="pzpills">${quick}</div></div>
    <div class="pzsec"><div class="calnav"><button class="iconbtn" data-act="pz-month" data-v="-1" aria-label="Voriger Monat" ${z.m <= min.slice(0, 7) ? 'disabled' : ''}>${ICON.left}</button><b>${title}</b><button class="iconbtn" data-act="pz-month" data-v="1" aria-label="Nächster Monat" ${z.m >= max.slice(0, 7) ? 'disabled' : ''}>${ICON.right}</button></div>
      <div class="pzcal">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(w => `<span class="wd">${w}</span>`).join('')}${cells}</div>
      <span class="mono small muted">${z.step ? 'Letzten Tag wählen' : 'Ersten Tag antippen, dann den letzten'}</span></div>
    <label class="row tgl" style="cursor:pointer;padding:0"><span style="display:flex;flex-direction:column;gap:2px"><span>Pause mit Buddys teilen</span><span class="small muted">${sh ? 'Crew und Freunde sehen „Pause bis …“.' : 'Aus: Deine Buddys sehen nichts davon.'}</span></span><input type="checkbox" role="switch" id="pz-share" ${sh ? 'checked' : ''}><i aria-hidden="true"></i></label>
    <button class="lnk" data-act="pz-privacy" style="align-self:flex-start;padding:0">Wer sieht was? Privatsphäre-Einstellungen</button>
    <span class="mono small" style="text-align:center;color:var(--dim)">${summary}</span>
    <button class="btn primary" data-act="pz-save" ${ask ? 'disabled' : ''}>${z.edit ? 'Speichern' : 'Pause eintragen'}</button>
    ${z.edit ? `<button class="btn ghost danger-t" data-act="pz-end">${z.from > t ? 'Pause löschen' : 'Pause beenden'}</button>` : ''}`);
}
function pzQuick(k) { const t = todayStr(); PZS.quick = k; PZS.step = 0; PZS.from = t; PZS.to = k === 'heute' ? t : k === 'drei' ? addDays(t, 2) : sundayOf(t); PZS.m = t.slice(0, 7); pauseSheet(); }
function pzDay(k) {
  const z = PZS; z.quick = '';
  if (!z.step) { z.from = z.to = k; z.step = 1; }
  else { if (k < z.from) { z.to = z.from; z.from = k; } else z.to = k; z.step = 0; }
  pauseSheet();
}
function pzSave() {
  const z = PZS; if (!z) return;
  savePause({ pid: z.pid, from: z.from, to: z.to });
  const msg = z.edit ? 'Pause gespeichert' : 'Pause eingetragen';
  PZS = null; closeModal(); toast(msg); render();
}
function pzEnd() {
  const z = PZS; if (!z || !z.pid) return;
  const t = todayStr(), y = addDays(t, -1);
  savePause(z.from <= y ? { pid: z.pid, from: z.from, to: y } : { pid: z.pid, from: z.from, to: z.to, deleted: true });
  PZS = null; closeModal(); toast(z.from > t ? 'Pause gelöscht' : 'Pause beendet. Schön, dass du wieder da bist!'); render();
}
async function setSharePause(v, el) {
  const r = await sb.from('profiles').update({ share_pause: v }).eq('id', cfg.me);
  if (r.error) { toast('Speichern hat nicht geklappt.'); if (el) el.checked = !v; return; }
  if (PROFILES[cfg.me]) PROFILES[cfg.me].share_pause = v; LS.set('profiles', PROFILES);
  pauseMirrors(v);
  if (PZS && $('#pz-share')) pauseSheet(); else render();
}
// Hinweis, wenn derselbe Trainingstag noch keine REGEN_H Stunden her ist (ändert nichts an den Flammen)
function regenHint(d, small) {
  const l = st().workouts.filter(w => w.person === cfg.me && w.data.day === d).pop();
  if (!l) return '';
  const h = (Date.now() - new Date(l.ts)) / 36e5;
  if (h >= REGEN_H) return '';
  const at = new Date(new Date(l.ts).getTime() + REGEN_H * 36e5);
  const when = `${at.toLocaleDateString('de-DE', { weekday: 'short' })} ${fmtTime(at.toISOString())}`;
  return `<div class="regen ${small ? 'small' : ''}"><span class="nic" aria-hidden="true">${ICON.moon}</span><span>${esc(dl(d))} war vor ${Math.max(1, Math.round(h))} h. Empfohlen sind mindestens ${REGEN_H} h Regeneration, also ab ${esc(when)}.</span></div>`;
}
function feedItem(e) {
  const d = e.data || {}, p = e.person, me = p === cfg.me;
  const wait = isPending(e.id) ? '<span class="chip wait">noch nicht synchronisiert</span>' : '';
  let t = '', m = fmtDate(e.ts) + ' · ' + fmtTime(e.ts), extra = '', href = '';
  const who = `<b>${me ? 'Du' : nm(p)}</b>`;
  if (e.type === 'workout') return feedWorkout(e);
  if (e.type === 'workout_edit') {
    const w = wById(d.ref); if (!w) return '';
    t = `${dayChip(w.data.day, d.as)}<span>${who} ${me ? 'hast' : 'hat'} ${d.as === cfg.me ? 'dein' : esc(d.as) + 's'} Training vom ${fmtDate(w.ts)} angepasst</span>`;
    extra = (d.chg.length ? d.chg : ['Werte korrigiert']).map(c => `<span class="chip">${esc(c)}</span>`).join('');
    href = '#training-log:' + encodeURIComponent(w.id);
  } else if (e.type === 'swap') {
    t = `${dayChip(d.day, p)}<span>${who} ${me ? 'hast' : 'hat'} heute ${esc(d.fromName)} durch ${esc(d.to.name)} getauscht</span>`;
    extra = '<span class="chip">für beide</span>';
  }
  let th = '';
  if (e.type === 'spot_react') {
    t = `<span>${who} ${me ? 'hast' : 'hat'} auf deinen Spot reagiert <span class="emo">${esc(d.emoji)}</span></span>`;
    const g = SPOT.gallery.find(x => x.id === d.spot);
    if (g) { href = '#spot-bild:' + encodeURIComponent(g.id); th = `<span class="fi-th"><img src="${spotUrl(g)}" alt="Spot öffnen"></span>`; }
  }
  const inner = `<span class="avlink" data-act="goprof" data-p="${esc(p)}">${avatar(p, 34)}</span><div><div class="t">${t}</div><div class="m">${m}</div>${extra || wait ? `<div class="chips">${extra}${wait}</div>` : ''}</div>${th}`;
  return href ? `<a class="fi ${th ? 'has-th' : ''}" href="${href}">${inner}</a>` : `<div class="fi">${inner}</div>`;
}

/* Training in den Neuigkeiten: wer, wann, wie lange. Darunter die Sätze und die Rekorde, eingeklappt hinter „Rekord“ in Tagesfarbe.
   Antippen führt zu den Details. */
const FEED_OPEN = new Set();
function feedWorkout(e) {
  const d = e.data || {}, p = e.person, me = p === cfg.me, ab = e.abort;
  const n = (d.entries || []).reduce((a, en) => a + en.sets.length, 0);
  const prs = improvements(e).filter(i => i.pr), col = TONE_HEX[DAY_TONE[d.day]] || '#fff', open = FEED_OPEN.has(e.id);
  const wait = isPending(e.id) ? '<span class="chip wait">noch nicht synchronisiert</span>' : '';
  const recBtn = prs.length ? `<button class="fi-rec" data-act="feed-rec" data-id="${esc(e.id)}" aria-expanded="${open}" style="color:${col}">${ICON.trophy}${prs.length === 1 ? 'Rekord' : prs.length + ' Rekorde'}<svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>` : '';
  return `<div class="fi fi-w"><span class="avlink" data-act="goprof" data-p="${esc(p)}">${avatar(p, 34)}</span><div>
      <a class="fi-link" href="#training-log:${encodeURIComponent(e.id)}"><div class="t"><span class="day t-${DAY_TONE[d.day]}">${esc(wlabel(e))}</span><span><b>${me ? 'Du' : nm(p)}</b> ${me ? 'hast' : 'hat'} ${ab ? 'abgebrochen' : 'abgeschlossen'}</span></div>
      <div class="m">${fmtDate(e.ts)} · ${fmtTime(e.ts)} · ${duration(d.start, d.end)}</div></a>
      <div class="fi-l2"><span class="muted">${ab ? `${ab.done} von ${ab.plan} Sätzen` : caOnly(e) ? `${sum(d.entries.flatMap(en => en.sets.map(z => int(z.r))))} Min.` : `${n} ${n === 1 ? 'Satz' : 'Sätze'}`}</span>${d.deload ? '<span class="chip dl">Deload</span>' : ''}${recBtn}${wait}</div>
      ${open ? `<ul class="rl fi-recs">${prs.map(i => `<li><span class="rn">${esc(i.name.replace(/\s*\(.*\)$/, ''))}</span>${i.labels.map(l => `<span class="rv" style="color:${col}">${esc(l)}</span>`).join('')}</li>`).join('')}</ul>` : ''}
      ${(() => { // Crew-Notizen zu diesem Training gebündelt, private nie
        const k = liveNotes().filter(x => x.workout_id === e.id && x.scope === 'crew' && x.user_id === p).length;
        return k ? `<a class="fi-notes" href="#training-log:${encodeURIComponent(e.id)}">${ICON_CREW14}${me ? 'Du hast' : nm(p) + ' hat'} ${k === 1 ? 'eine Notiz' : k + ' Notizen'} geschrieben</a>` : ''; })()}
    </div></div>`;
}

/* ---------- Training ---------- */
function normalizeDraft(d) {
  if (!d || !Array.isArray(d.items)) return null;
  d.swapIgnored = d.swapIgnored || [];
  const rs = d.rest;   // 3.9.6: laufende Satzpause
  d.rest = rs && d.items[rs.i] && d.items[rs.i].sets[rs.j] && d.items[rs.fi] && +rs.total > 0 && +rs.start > 0 ? { i: +rs.i, j: +rs.j, fi: +rs.fi, fj: +rs.fj, total: +rs.total, start: +rs.start } : null;
  const tm = d.tmr;
  TIMER = tm && d.items[tm.i] && d.items[tm.i].sets[tm.j] && tm.total > 0 ? { i: tm.i, j: tm.j, f: tm.f === 'r' ? 'r' : 'w', total: +tm.total, start: +tm.start, acc: +tm.acc || 0, paused: !!tm.paused } : null;
  d.items.forEach(it => {
    it.ex = cleanEx(it.ex); it.note = it.note || ''; it.feel = it.feel || ''; it.wu = it.wu || [];
    it.sets = (it.sets || []).map(s => ({ w: s.w ?? '', neg: !!s.neg, alt: s.alt ?? '', r: s.r ?? '', done: !!s.done, f: SET_FEEL[s.f] ? s.f : '', mk: s.mk || '', lab: s.lab || '', man: !!s.man, add: !!s.add, a: ADD_WHY[s.a] ? s.a : '', t: int(s.t) || 0, ph: s.ph == null || s.ph === '' ? null : num(s.ph), v: s.v ?? '', u: s.u ?? '', ...(num(s.okw) > 0 ? { okw: num(s.okw) } : {}), ...(int(s.okr) > 0 ? { okr: int(s.okr) } : {}) }));
    it.rm = Array.isArray(it.rm) ? it.rm.map(r => (REM_WHY[r] ? r : '')) : [];
    it.tt = int(it.tt) || (isTimed(it.ex.type) || it.ex.kt || it.ex.type === 'ca' ? it.ex.min : 0);
    if (it.hint === undefined) { try { const pl = planFor(it.ex); it.hint = d.deload ? DELOAD_HINT : pl.hint; it.kind = d.deload ? 'deload' : pl.kind; } catch (e) { it.hint = ''; it.kind = ''; } }
  });
  return d;
}
const DELOAD_HINT = 'Deload: Gewicht −10 %, halbe Sätze, Wiederholungen am unteren Ende.';
// Ein Satz im laufenden Training. Bei Körpergewichtsübungen ist w der Wert der aktiven Seite (+ Zusatz oder − Abzug), alt der gemerkte Wert der anderen Seite.
function blankSet(w, extra = {}) { return { w: w == null || w === 0 ? '' : fmtIn(w), neg: w < 0, alt: '', r: '', done: false, f: '', mk: '', lab: '', man: false, ...extra }; }
// 3.9.3: Gerät je Person. Meine Wahl (gear_pref) gilt vor dem Gerät im Plan.
// 3.12: je Griff: eigene Wahl, sonst das Gerät der letzten Einheit mit diesem Griff, sonst der Plan, sonst die Wahl beim Standardgriff
const gpKey = x => { const k = gk(x); return libTarget(st().lib, x.id) + (k ? '|' + k : ''); };
const gearPref = (x, p = cfg.me) => (st().gpref[p] || {})[gpKey(x)];
function myGear(x, p = cfg.me) {
  if (!x || x.type !== 'kg') return '';
  const own = gearPref(x, p); if (own) return own;
  const k = gk(x); if (!k) return gearOf(x);
  const t = libTarget(st().lib, x.id), h = (st().hist[p][t] || []).filter(z => z.type === 'kg' && z.g && gripCanon(x, z.gr) === k).pop();
  return h ? h.g : x.gear ? gearOf(x) : (st().gpref[p] || {})[t] || gearOf(x);
}
const gearN = (p, id, g, gr) => (st().hist[p][id] || []).filter(h => h.type === 'kg' && h.g === g && (gr == null || (h.gr || '') === gr)).length;
// keep: Gerät von x behalten (Griff oder Gerät gerade von Hand gewählt)
function newItem(x, deload, keep) {
  x = aimEx(x);   // 3.10: Spanne des eigenen Ziels
  if (x.type === 'kg' && !keep) { const g = myGear(x); if (g && g !== x.gear) x = { ...x, gear: g }; }
  const pl = planFor(x);
  let n = Math.max(1, +x.sets || 1), plan = pl.sets.slice(0, n), hint = pl.hint, kind = pl.kind;
  if (deload) {
    n = Math.max(1, Math.ceil(n / 2));
    const w = isTimed(x.type) ? (x.type === 'tr' ? x.min : null) : x.type === 'ca' || pl.base == null ? null : Math.max(x.type === 'kg' && isPlated(x) ? baseW(x) : -999, roundTo(deloadW(pl.base), stepOf(x)));
    plan = Array.from({ length: n }, (z, j) => ({ w, mk: w == null ? '' : 'deload', lab: w == null ? '' : 'DELOAD', v: (pl.sets[j] || pl.sets[0] || {}).v, u: (pl.sets[j] || pl.sets[0] || {}).u }));
    hint = DELOAD_HINT; kind = 'deload';
  }
  const sets = plan.map((ps, j) => {
    const w = x.type === 'time' ? null : ps.w;
    const s = blankSet(w, { mk: ps.mk || '', lab: ps.lab || '', t: deload ? 0 : ps.t || 0, ph: deload || ps.ph == null ? null : ps.ph });
    if (x.type === 'ca') { s.v = ps.v == null ? '' : String(ps.v); s.u = ps.u == null ? '' : String(ps.u); }
    if (x.type === 'bw') {
      const side = lastSides(cfg.me, x, j);
      s.alt = s.neg ? fmtIn(side.plus) : fmtIn(side.minus);
    }
    // 3.9: in lb auf ganze lb-Scheiben je Seite runden
    if (s.w !== '' && isPlated(x) && unitOf(x) === 'lb') { const g = Math.min(...myPlates('lb')), side = num(wDisp(s.w, x)); s.w = wStore(fmtIn(Math.round(side / g) * g), x); }
    // 3.11.1: Maschine, Kabel, Hantel in lb: umgerechnete krumme Werte auf 2,5 lb, glatte lb-Gewichte bleiben
    if (s.w !== '' && x.type === 'kg' && !isPlated(x) && unitOf(x) === 'lb') { const v = num(s.w) * LB; if (Math.abs(v - Math.round(v)) > 0.1) s.w = fmtIn(r2(Math.max(2.5, Math.round(v / 2.5) * 2.5) / LB)); }
    return s;
  });
  return { ex: x, note: '', feel: '', wu: [], swappedFrom: null, swapBy: null, removed: false, hint, kind, phase: deload ? '' : pl.phase || '', sets, tt: isTimed(x.type) || x.kt || x.type === 'ca' ? (deload ? x.min : pl.tt || x.min) : 0, vd: deload ? '' : pl.vdir || '', rm: [], og: gripOf(x) };
}
/* 3.11.2: Cardio nach dem Krafttraining (Manu 27.12.). Gerät antippen, dann geht es los. Der Plan bleibt unberührt.
   Zusätzliches Cardio bremst Kraft und Muskelaufbau nicht (Schumann et al. 2022), deshalb bei jedem Ziel. */
const lastCaOf = id => (st().hist[cfg.me][id] || []).filter(h => h.type === 'ca' && h.sets.some(z => int(z.r) > 0)).pop();
function caDevs() {
  const pl = planOf(cfg.me, skind()), d = PD(pl).find(x => caDay(pl[x])), own = d ? pl[d].exercises.map(x => x.id) : [];
  const key = L => { const h = lastCaOf(L.id); return h ? +new Date(h.ts) : 0; }, ix = L => { const i = Object.keys(CA_F).indexOf(L.id); return i < 0 ? 99 : i; };
  return Object.values(st().lib || {}).filter(L => L.type === 'ca' && !L.del && !L.into && !L.hidden && (!L.owner || L.owner === cfg.me))
    .sort((a, b) => key(b) - key(a) || own.includes(b.id) - own.includes(a.id) || ix(a) - ix(b));
}
function caSheet() {
  sheet(`<div class="rowbetween" style="align-items:center"><h2>Cardio starten</h2><button class="iconbtn glass" data-act="mclose" aria-label="Schließen">${ICON.x}</button></div>
    <span class="small muted" style="margin-top:-8px">Gerät antippen, dann geht es los.</span>
    <div class="cadevs">${caDevs().map(L => { const h = lastCaOf(L.id); return `<button type="button" class="glass cadev" data-act="ca-start" data-id="${esc(L.id)}"><b>${esc(L.name)}</b><span class="mono small muted">${h ? `zuletzt ${sum(h.sets.map(z => int(z.r)))} Min. ` : ''}›</span></button>`; }).join('')}</div>`);
}
function startCardio(id) {
  const L = libGet(id), w = todayWorkout(); if (!L || L.type !== 'ca' || draft) return;
  if (!w || w.abort || todayCa()) { closeModal(); render(); return; }
  const k = skind(), pl = planOf(cfg.me, k), d = PD(pl).find(x => caDay(pl[x])), day = d || DAYS.find(x => !pl[x]) || w.data.day;
  const x = (d && pl[d].exercises.find(y => y.id === id)) || exFromLib(L, { sets: 1 });
  draft = { day, plan: k, extra: true, short: d ? dl(d, cfg.me, k) : 'CAR', title: d ? pl[d].title : 'Cardio', start: new Date().toISOString(), deload: false, deloadSkipped: false, swapIgnored: [], items: [newItem(clone(x), false)], wu: null };
  closeModal(); saveDraft(); location.hash = '#training';
}
function partnerSwapsToday(day) {
  const mates = crewMates(), latest = {};
  if (draft && draft.plan === 'mine') return [];
  st().swaps.filter(e => mates.includes(e.person) && e.data.day === day && e.data.date === todayStr()).forEach(e => { latest[e.data.fromId] = e; });
  return Object.values(latest);
}
function startTraining(skipDeload, pick, k = skind()) {
  { const w = todayWorkout(); if (w && !w.abort) { toast('Heute schon trainiert. Morgen geht es weiter.'); return; } }
  const me = cfg.me, day = pdays(me, k).includes(pick) ? pick : nextDay(me, k), plan = planOf(me, k)[day];
  if (!plan) return;
  const dlS = deloadState(me), deload = dlS.active && !skipDeload;
  draft = { day, plan: k, title: plan.title, start: new Date().toISOString(), deload, deloadSkipped: dlS.active && !!skipDeload, swapIgnored: [], items: plan.exercises.map(x => newItem(clone(x), deload)) };
  ssStageAll();
  draft.wu = caDay(plan) ? null : { dev: wuDev(day, draft.items), min: '', done: false, skip: false };   // 3.10: Aufwärmen als erster Schritt
  if (k === 'crew') partnerSwapsToday(day).forEach(sw => {
    const i = draft.items.findIndex(t => t.ex.id === sw.data.fromId);
    if (i < 0) return;
    const it = newItem(clone(sw.data.to), deload);
    it.swappedFrom = { id: sw.data.fromId, name: sw.data.fromName }; it.swapBy = sw.person;
    draft.items[i] = it;
  });
  saveDraft(); location.hash = '#training';
}
const hasEntries = it => it.sets.some(s => s.done || int(s.r) > 0) || !!(it.note || '').trim() || !!(it.cnote || '').trim();
const workCount = () => { let done = 0, tot = 0; draft.items.forEach(it => it.sets.forEach(s => { tot++; if (s.done) done++; })); return { done, tot }; };
function trainCountText() { const { done, tot } = workCount(); return draft.edit ? `${done} / ${tot} Sätze` : `${done} / ${tot} Sätze · ${duration(draft.start, new Date().toISOString())}`; }
function viewTraining() {
  const { done, tot } = workCount();
  return `<header class="trainhead" id="head">
      <div class="row">${backBtn('start', 'Zurück zum Start')}<span class="count" id="tp-count">${trainCountText()}</span>${bellBtn('tbell')}</div>
      <div class="ttl"><div><h1 class="kurz">${esc(dlDraft())}</h1><div class="sub">${esc(draft.title)}</div></div>${draft.deload ? '<span class="pill dl">Deload</span>' : ''}</div>
      ${draft.plan !== 'mine' && !draft.extra ? vorBlock(draft.day, true) : ''}
      <div class="bar"><i id="tp-bar" style="width:${tot ? done / tot * 100 : 0}%"></i></div>
    </header>
    <main class="view notab">${wuCard()}${draft.items.map((it, i) => cardHtml(i)).join('')}
      <button class="btn glass addex" data-act="tr-add">${ICON.plus} Übung hinzufügen</button></main>
    ${timerBar()}
    ${trainBar()}`;
}
// 3.9.8: „Werte eintragen“ – die Leiste zeigt, wie viele Sätze noch offen sind; X beendet das Nachtragen
let FILL = null;
const openSets = () => draft.items.reduce((a, it) => a + (it.removed && !hasEntries(it) ? 0 : it.sets.filter(x => setOpen(it, x)).length), 0);
// 3.9.9.3: beim Nachtragen ist ein Satz erst fertig, wenn er bewertet ist (gelber Haken)
const fillOpen = () => draft.items.reduce((a, it) => a + (it.removed && !hasEntries(it) ? 0 : it.sets.filter(x => !x.done).length), 0);
function trainBar() {
  if (FILL) { const n = fillOpen(); return `<div class="trainbar fillbar"><button class="btn glass fillcnt" data-act="fill-go" data-rim>${n} von ${FILL.total || n} offen</button><button class="btn x" data-act="fill-end" aria-label="Nachtragen beenden">${ICON.x}</button></div>`; }
  return `<div class="trainbar"><button class="btn primary" data-act="finish-ask">Training abschließen</button><button class="btn x" data-act="discard-ask" aria-label="Training verwerfen">${ICON.x}</button></div>`;
}
function fillTarget() {
  for (const { i, j } of trainSeq()) { const it = draft.items[i], x = it.sets[j]; if (it.removed && !hasEntries(it)) continue; if (setOpen(it, x)) return { i, j, f: it.ex.type === 'kg' && !num(x.w) ? 'w' : 'r' }; if (!x.done) return { i, j, f: 'c' }; }
  return null;
}
function fillMark(go) {
  if (!FILL || !draft) return;
  document.querySelectorAll('.fillme').forEach(e => e.classList.remove('fillme', 'blink'));
  const tb = $('.trainbar'), t = fillTarget();
  if (!t) { FILL = null; if (tb) tb.outerHTML = trainBar(); finishSheet(); return; }
  if (tb) { if (!tb.classList.contains('fillbar')) tb.outerHTML = trainBar(); else { const c = tb.querySelector('.fillcnt'); const n = `${fillOpen()} von ${FILL.total} offen`; if (c.textContent !== n) c.textContent = n; } }
  const inp = t.f === 'c' ? document.querySelector(`[data-row="${t.i}-${t.j}"] .check`) : document.getElementById(`${t.f}-${t.i}-${t.j}`) || document.getElementById(`r-${t.i}-${t.j}`), fld = inp && (t.f === 'c' ? inp : inp.closest('.field') || inp);
  if (!fld) return;
  const key = `${t.i}-${t.j}-${t.f}`, moved = FILL.key !== key; FILL.key = key;
  fld.classList.add('fillme'); if (moved || go) { void fld.offsetWidth; fld.classList.add('blink'); }
  if (moved || go) { const a = $('#app'), r = fld.getBoundingClientRect(); a.scrollTo({ top: a.scrollTop + r.top - innerHeight * 0.38, behavior: 'smooth' }); }
}
function pendingSwapFor(it) {
  if (!draft || draft.edit || it.swappedFrom || it.removed) return null;
  return partnerSwapsToday(draft.day).find(sw => sw.data.fromId === it.ex.id && !draft.swapIgnored.includes(sw.id)) || null;
}
const hasWarmup = it => it.ex.warmup && it.ex.type === 'kg' && !it.ex.kt && !it.removed && !(draft && draft.edit);
function warmupKg(it) {
  const W = num(it.sets[0] && it.sets[0].w) || workW(it.sets.map(s => ({ w: s.w, r: 1 })));
  if (!(W > 0)) return 0;
  return Math.min(W, Math.max(baseW(it.ex), roundTo(W * WARMUP[0], 2.5)));
}
function warmupLabel(it) {
  const [p, reps] = WARMUP, x = it.ex, u = unitOf(x), b = baseW(x);
  const two = v => `<span>Aufwärmen</span><b>${v}</b>`;
  const kg = warmupKg(it);
  if (!kg) return two(`${Math.round(p * 100)} % × ${reps}`);
  if (isPlated(x)) { const side = roundU(toU((kg - b) / 2, u), u); return two(side > 0 ? `<i class="f2i">2x</i> ${fmtN(side)} ${u} × ${reps}` : `${gearOf(x) === 'pm' ? 'Ohne Scheiben' : 'Leere Stange'} × ${reps}`); }
  return two(`${fmtU(kg, u)} × ${reps}`);
}
// Eingabe der Notiz im Training: Mein Plan nur privat, Crew-Plan mit Umschalter Privat / Crew (jede Seite mit eigenem Text)
function noteInput(it, i) {
  if (draft.plan === 'mine' || !hasCrew()) return `<label class="note"><span>${ICON_LOCK14} Notiz · Privat</span><textarea id="note-${i}" data-note="${i}" rows="2" placeholder="z. B. Schulter zwickt, nächstes Mal enger greifen">${esc(it.note || '')}</textarea></label>`;
  const sc = it.nscope === 'crew' ? 'crew' : 'private';
  return `<div class="note"><div class="seg nswitch" role="group" aria-label="Notiz für"><button type="button" data-act="nscope" data-i="${i}" data-v="private" aria-pressed="${sc === 'private'}">${ICON_LOCK14}Privat${(it.note || '').trim() && sc !== 'private' ? ' ·' : ''}</button><button type="button" data-act="nscope" data-i="${i}" data-v="crew" aria-pressed="${sc === 'crew'}">${ICON_CREW14}Crew${(it.cnote || '').trim() && sc !== 'crew' ? ' ·' : ''}</button></div>
    <textarea id="note-${i}" data-note="${i}" data-scope="${sc}" rows="2" aria-label="${sc === 'crew' ? 'Notiz für deine Crew' : 'Private Notiz'}" placeholder="${sc === 'crew' ? 'Deine Crew sieht diese Notiz, z. B. Bank 3 wackelt' : 'Nur du siehst diese Notiz, z. B. Schulter zwickt'}">${esc(sc === 'crew' ? it.cnote || '' : it.note || '')}</textarea></div>`;
}
/* 3.10: Aufwärmen (Abschnitt 5, Designs TR-46 bis TR-49). 5–8 Min. locker auf einem Cardio-Gerät, passend zu den Muskeln des Tages:
   Oberkörper Rudergerät, Beine Fahrrad-Ergometer, gemischt Crosstrainer. Persönlich tauschbar, zählt nicht ins Volumen, überspringbar.
   Allgemeines Aufwärmen verbessert die Leistung meist (Fradkin et al. 2010); der spezifische Aufwärmsatz (60 % × 6) bleibt (Ribeiro et al. 2020). */
const WU_DEV = { row: 'Rudergerät', cross: 'Crosstrainer', rad: 'Fahrrad-Ergometer', step: 'Stepper', flach: 'Laufband', lauf: 'Laufband mit Steigung' };   // 3.11.4: ohne Steigung bzw. mit Eingabe (wu.inc). Nie Teil der Cardio-Steigerung
const WU_LEGS = new Set(['Quadrizeps', 'Beinbeuger', 'Gesäß', 'Seitliches Gesäß', 'Adduktoren', 'Waden', 'Schienbein', 'Hüftbeuger']);
function wuDev(day, items) {
  const own = LS.get('wu.dev', {})[day]; if (WU_DEV[own]) return own;
  let legs = 0, up = 0;
  items.forEach(it => { const m = it.ex.muscles || libMuscles(it.ex.id, it.ex.name) || { p: [] }; (m.p || []).forEach(k => { const g = HUB_OF[k]; if (!g || g === 'Gerader Bauch' || g === 'Schräge Bauchmuskeln') return; if (WU_LEGS.has(g)) legs++; else up++; }); });
  return legs > up * 2 ? 'rad' : up > legs * 2 ? 'row' : 'cross';
}
function wuInc() { const el = $('#wu-inc'); if (!el || !draft || !draft.wu) return; const n = Math.min(30, Math.max(0, num(el.value) || 0)); draft.wu.inc = n ? fmtN(n) : ''; LS.set('wu.inc', draft.wu.inc); }
function wuCard() {
  const w = draft && !draft.edit && draft.wu; if (!w || w.skip) return ''; const inc = w.dev === 'lauf';
  return `<article class="ex glass wucard ${w.done ? 'done' : ''}" data-card="wu">
    <div class="ex-head"><div class="nm"><h3>Aufwärmen</h3><span class="tgt gsub">${WU_DEV[w.dev]}</span><span class="tgt">5–8 Min. · locker</span></div></div>
    ${w.done ? '' : '<div class="exhint" style="color:var(--dim);font-weight:400">Locker, du kannst dich dabei noch unterhalten. Zählt nicht zu deinen Sätzen.</div>'}
    <div class="sets ${inc ? 'ca2' : 'time'}"><div class="cols"><span></span><span class="r">Zeit</span>${inc ? '<span class="r">Steigung</span>' : ''}<span></span></div>
      <div class="set ${w.done ? 'ok' : ''}"><span class="n"></span><label class="field"><input id="wu-min" inputmode="decimal" autocomplete="off" aria-label="Aufwärmen in Minuten" value="${esc(w.min)}" placeholder="6:00"><span>min</span></label>${inc ? `<label class="field"><input id="wu-inc" inputmode="decimal" autocomplete="off" aria-label="Steigung in Prozent" value="${esc(w.inc != null ? w.inc : LS.get('wu.inc', ''))}" placeholder="–"><span>%</span></label>` : ''}
      <button class="check" data-act="wu-done" aria-label="Aufwärmen erledigt" aria-pressed="${w.done}">${ICON.check}</button></div></div>
    ${w.done ? '' : `<div class="wulinks"><button class="lnk" data-act="wu-dev">${ICON.swap}Gerät tauschen</button><button class="lnk" data-act="wu-skip">Überspringen</button></div>`}
  </article>`;
}
function exCard(it, i, P) {   // P: nur die Teile für die Supersatz-Karte { ab, on }
  const x = it.ex, me = cfg.me, u = unitOf(x), pl = isPlated(x);
  const mine = lastAny(me, x.id, xk(x));
  const unit = isTimed(x.type) || x.kt ? ' s' : x.type === 'ca' ? ' Min.' : '';
  const ft = x.kt ? 'kt' : x.type, hold = x.type === 'time' || x.kt;   // 3.11: Gewicht × Zeit bewertet wie Zeitübungen
  const hint = it.hint || '';
  const sw = pendingSwapFor(it);
  const lastReps = j => x.type === 'tr' ? (mine && mine.type === 'tr' && mine.sets[j] ? mine.sets[j].r : '–') : (draft.deload ? x.min : mine && mine.type === x.type && mine.sets[j] ? mine.sets[j].r : x.max);
  const tField = (s, j, f) => {
    const tm = !draft.edit && TIMER && TIMER.i === i && TIMER.j === j ? TIMER : null;
    const left = tm ? tmrLeft() : 0;
    const ph = f === 'r' && !hold ? lastReps(j) : (it.tt || x.min);
    const sd = tm && tm.side ? tmrPhase() : null;
    return `<div class="field kgf tf ${tm ? (tm.paused ? 'pause' : 'run') : ''}" id="tf-${i}-${j}" ${tm ? `style="--p:${Math.round((1 - left / tm.total) * 100)}%"` : ''}><button class="sign" data-act="tmr" data-i="${i}" data-j="${j}" ${s.done || draft.edit ? 'disabled' : ''} aria-label="${tm ? (tm.paused ? 'Timer fortsetzen' : 'Timer pausieren') : `Timer Satz ${j + 1} starten`}">${tm && !tm.paused ? ICON.pause : ICON.play}</button>${sd ? `<span class="tside" id="tsd-${i}-${j}">${sd.label}</span>` : ''}<input id="${f}-${i}-${j}" data-i="${i}" data-j="${j}" data-f="${f}" inputmode="numeric" autocomplete="off" aria-label="Sekunden Satz ${j + 1}" value="${tm ? fmtClock(sd ? sd.left : left) : esc(s[f])}" placeholder="${ph}" ${tm ? 'readonly' : ''}><span>s</span></div>`;
  };
  const wField = (s, j) => {
    if (x.type === 'tr') return tField(s, j, 'w');
    if (x.type === 'kg') return `<label class="field ${s.mk ? 'mk-' + s.mk : ''}${s.ph != null ? ' wphf' : ''}${pl ? ' two' : ''}">${pl ? '<span class="f2" aria-hidden="true">2x</span>' : ''}<input id="w-${i}-${j}" data-i="${i}" data-j="${j}" data-f="w" inputmode="decimal" autocomplete="off" aria-label="${pl ? 'Gewicht je Seite' : 'Gewicht'} Satz ${j + 1}${s.ph != null ? `, eine Platte schwerer als ${fmtU(s.ph, u)}` : ''}" value="${esc(wDisp(s.w, x))}" placeholder="${s.ph != null ? ' ' : '–'}"><span>${u}</span>${s.ph != null ? `<span class="wph" aria-hidden="true"><b>↑</b> ${fmtN(roundU(toU(s.ph, u), u))}</span>` : ''}</label>`;
    if (x.type !== 'bw') return '';
    const st_ = num(s.w) > 0 ? (s.neg ? 'minus' : 'plus') : '';
    return `<div class="field kgf ${st_}" id="wf-${i}-${j}"><button class="sign" data-act="sign" data-i="${i}" data-j="${j}" ${s.done ? 'disabled' : ''} aria-label="${s.neg ? 'Abzug' : 'Zusatzgewicht'}${s.done ? ', gesperrt solange abgehakt' : `, tippen für ${s.neg ? 'Zusatzgewicht' : 'Abzug'}`}">${s.neg ? '−' : '+'}</button><input id="w-${i}-${j}" data-i="${i}" data-j="${j}" data-f="w" inputmode="decimal" autocomplete="off" aria-label="${s.neg ? 'Abzug' : 'Zusatzgewicht'} Satz ${j + 1}" value="${esc(s.w)}" placeholder="0"><span>kg</span></div>`;
  };
  // 3.9.6: Bewertung im Haken. Antippen schiebt die vier Stufen über die Satzzeile, erst eine Stufe hakt ab.
  const rate = RATE && rateIs().includes(i) ? RATE.j : -1, rest = restOf();
  const BATTERY = '<svg width="22" height="14" viewBox="0 0 22 14" fill="none" aria-hidden="true"><rect x="1" y="1" width="17" height="12" rx="3" stroke="currentColor" stroke-width="1.6"/><rect x="19.2" y="4.5" width="1.8" height="5" rx=".9" fill="currentColor"/></svg>';
  const checkBtn = (s, j) => {
    if (rest && rest.i === i && rest.j === j && !s.done) { const left = restLeft();
      return `<button class="check rest" data-act="check" data-i="${i}" data-j="${j}" aria-label="Pause läuft, tippen zum Beenden" role="timer"><svg viewBox="0 0 46 46" aria-hidden="true"><path id="rest-p" d="${REST_PATH}" fill="none" stroke="var(--tone)" stroke-width="1.5" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${-(1 - left / rest.total)}"/></svg><b id="rest-t">${fmtClock(left)}</b></button>`; }
    if (rate === j) return `<button class="check gk" data-act="check" data-i="${i}" data-j="${j}" aria-label="Bewertung schließen" aria-expanded="true">${BATTERY}</button>`;
    const lab = s.done && SET_FEEL[s.f] ? `<span class="cv${hold || x.type === 'ca' ? ' cvt' : ''}">${feelLab(ft, s.f)}</span>` : ICON.check;
    return `<button class="check" data-act="check" data-i="${i}" data-j="${j}" aria-label="Satz ${j + 1} ${s.done ? `erledigt${SET_FEEL[s.f] ? ', ' + feelLab(ft, s.f) + ', tippen zum Ändern' : ''}` : 'bewerten und abhaken'}" aria-pressed="${s.done}">${lab}</button>`;
  };
  const rateMask = (s, j) => rate !== j ? '' : `<div class="rmask${RATE.shown ? ' open' : ''}" role="group" aria-label="${x.type === 'ca' ? 'Wie anstrengend war' : hold ? 'Wie lange hättest du' : 'Wie viele Wiederholungen wären'} in Satz ${j + 1} ${x.type === 'ca' ? 'es' : hold ? 'noch halten können' : 'noch drin gewesen'}?">${['a4', 'a2', 'a1', 'lim'].map(k => `<button data-act="rate" data-i="${i}" data-j="${j}" data-v="${k}" aria-pressed="${s.done && SET_FEEL[s.f] === SET_FEEL[k]}">${feelLab(ft, k)}</button>`).join('')}</div>`;
  // 3.11: Cardio: Minuten und die Werte des Geräts
  const caRow = (s, j) => `<label class="field"><input id="r-${i}-${j}" data-i="${i}" data-j="${j}" data-f="r" inputmode="numeric" autocomplete="off" aria-label="Minuten Satz ${j + 1}" value="${esc(s.r)}" placeholder="${it.tt || x.min}"><span>Min.</span></label>${caF(x).map(([k, l, im]) => `<label class="field"><input id="${k}-${i}-${j}" data-i="${i}" data-j="${j}" data-f="${k}" inputmode="${im}" autocomplete="off" aria-label="${esc(l)} Satz ${j + 1}" value="${esc(s[k])}" placeholder="–"></label>`).join('')}`;
  const rowL = it.sets.map((s, j) => `<div class="set ${s.done ? 'ok' : ''}${rate === j ? ' rating' : ''}" data-row="${i}-${j}">
      <span class="n">${P ? `<span class="abx${P.on === j ? ' on' : ''}">${P.ab}</span>` : j + 1}</span>${x.type === 'ca' ? caRow(s, j) : wField(s, j)}
      ${x.type === 'ca' ? '' : hold ? tField(s, j, 'r') : `<label class="field"><input id="r-${i}-${j}" data-i="${i}" data-j="${j}" data-f="r" inputmode="numeric" autocomplete="off" aria-label="Wiederholungen Satz ${j + 1}" value="${esc(s.r)}" placeholder="${s.t && !draft.deload ? 'mind. ' + s.t : lastReps(j)}"${s.t && !draft.deload ? ' class="rt"' : ''}><span>×</span></label>`}
      ${checkBtn(s, j)}${rateMask(s, j)}
    </div>${s.lab && !P && x.type !== 'time' ? `<div class="setlab" id="sl-${i}-${j}"><span></span><span class="${s.mk === 'deload' ? 'dl' : ''}${x.type === 'kg' ? ' c' : ''}">${esc(uText(s.lab, u))}</span></div>` : ''}`), rows = rowL.join('');
  const cols = x.type === 'ca' ? `<div class="cols"><span></span><span class="r">Zeit</span>${caF(x).map(([k, l]) => `<span class="r">${esc(l)}</span>`).join('')}<span></span></div>`
    : x.kt ? `<div class="cols"><span></span><span class="r">${u}</span><span class="r">Sek.</span><span></span></div>`
    : x.type === 'time' ? `<div class="cols"><span></span><span class="r">Sekunden</span><span></span></div>`
    : x.type === 'tr' ? `<div class="cols"><span></span><span class="r">Zeit</span><span class="r">Wdh.</span><span></span></div>`
    : `<div class="cols"><span></span><span class="r">${x.type === 'bw' ? '± kg' : u}</span><span class="r">Wdh.</span><span></span></div>`;
  const warm = hasWarmup(it) ? `<div class="wsets"><div class="wset ${it.wu[0] ? 'ok' : ''}"><span class="n">${P ? `<span class="abx${P.won ? ' on' : ''}">${P.ab}</span>` : 'W'}</span><span class="wv wv2" id="wu-${i}">${warmupLabel(it)}</span><button class="check" data-act="wu" data-i="${i}" aria-label="Aufwärmsatz erledigt" aria-pressed="${!!it.wu[0]}">${ICON.check}</button></div></div>` : '';
  const kgTag = '', cls = `${x.type}${x.kt ? ' kt' : ''}`;
  if (P) return { rows: rowL.map(z => `<div class="sets ${cls}">${z}</div>`), warm, u, unit };
  const gs = x.type === 'kg' ? gearsOf(x) : [], g = xg(x), gr = it.removed ? '' : gripOf(x), grOff = !draft.edit && it.sets.some(z => z.done);
  const firstQ = !draft.edit && gs.length > 1 && !gearPref(x) && !lastAny(me, x.id);
  const dot = !draft.edit && gs.length > 1 && !gearPref(x) && !GEAR_SEEN.has(x.id);
  const tags = [it.swappedFrom ? `<span class="tag">${draft.edit ? 'statt' : 'Heute statt'} ${esc(it.swappedFrom.name)}${it.swapBy && it.swapBy !== me ? ` · von ${esc(it.swapBy)}` : ''}</span>` : '', it.removed ? '<span class="tag warn">Nicht mehr im Plan</span>' : '', x.personal ? '<span class="tag">Nur ich</span>' : '', kgTag].join('');
  return `<article class="ex glass ${it.sets.length && it.sets.every(s => s.done) ? 'done' : ''} ${it.removed ? 'gone' : ''}" data-card="${i}" data-swaphint="${sw ? esc(sw.id) : ''}">
    <div class="ex-head"><div class="nm"><h3>${esc(x.name)}</h3>${(g && g !== 'bw') || gr ? `<span class="tgt gsub">${esc([g && g !== 'bw' ? gearLabel(g) : '', gr ? gripLabel(gr) : ''].filter(Boolean).join(' · '))}</span>` : ''}<span class="tgt">${it.sets.length ? (SIDE_HOLD.has(x.id) ? `${it.sets.length} × 2×${it.tt || x.min} s · je Seite` : `${it.sets.length}×${x.min}–${x.max}${unit || ' Wdh.'}${PER_SIDE.has(x.id) ? ' je Seite' : ''}`) : 'Heute ausgelassen'}${it.extra ? '<span class="tag xtag">Heute extra</span>' : ''}</span>
      ${tags ? `<div class="tags">${tags}</div>` : ''}</div>
      <div class="exbtns">${x.type === 'kg' && !it.removed ? `<button class="platebtn cfgbtn${it.cfg ? ' on' : ''}" data-act="excfg" data-i="${i}" aria-expanded="${!!it.cfg}" aria-label="Übung einstellen${dot ? ', noch nicht eingestellt' : ''}">${ICON.tune}${dot ? '<i class="dot" aria-hidden="true"></i>' : ''}</button>` : ''}${pl && !it.removed ? `<button class="platebtn" data-act="mentor" data-i="${i}" aria-label="Scheiben-Mentor: Scheiben je Seite">${ICON.plate}</button>` : ''}</div></div>
    ${hint && it.sets.length ? `<div class="exhint">${whyText(uText(hint, u), it, u)}${varBtn(it, i)}${it.kind === 'plateau' && !draft.deload ? `<div class="btnrow"><button class="btn small" data-act="plateau-down" data-i="${i}">Heute −10 %</button></div><span class="small muted">Oder im Plan die Spanne anheben, z. B. ${x.min}–${x.max} → ${x.min + 2}–${x.max + 2}.</span>` : ''}</div>` : ''}
    ${sw ? `<div class="swaphint"><span><b>${nm(sw.person)}</b> hat heute ${esc(sw.data.fromName)} durch <b>${esc(sw.data.to.name)}</b> getauscht.</span><div class="btnrow"><button class="btn small primary" data-act="swap-follow" data-i="${i}" data-id="${esc(sw.id)}">Auch tauschen</button><button class="btn small ghost" data-act="swap-ignore" data-id="${esc(sw.id)}">Nein</button></div></div>` : ''}
    ${firstQ ? `<div class="gearq glass" data-rim><div class="rowbetween"><b>An welchem Gerät trainierst du?</b><button type="button" class="qbtn" data-act="gear-help" data-i="${i}" aria-label="Welches Gerät? Erklärung">?</button></div><div class="ddw">${ddBtn(gearO(g), `id="ddq-${i}" data-act="tr-gear" data-i="${i}"`)}</div></div>` : ''}
    <div class="howrow"><details class="how"><summary>Ausführung & Video</summary><div class="body">
      ${(() => { const Lx = libGet(x.id), cue = Lx ? Lx.cue : x.cue; return cue ? `<p style="white-space:pre-line">${esc(cue)}</p>` : '<p class="small warn-t">Noch keine Ausführungshinweise hinterlegt. Ergänzen unter Plan → Bibliothek.</p>'; })()}
      ${x.image ? `<img src="${esc(x.image)}" alt="${esc(x.name)}" loading="lazy">` : ''}
      ${(() => { const Lx = libGet(x.id), v = (Lx && Lx.video) || x.video; return `<a class="vlink" href="${esc(videoUrl({ name: x.name, video: v }))}" target="_blank" rel="noopener">▶ ${v ? 'Video ansehen' : 'Shorts auf YouTube'}</a>`; })()}
    </div></details>
    <details class="how mus" data-ex="${esc(x.id)}" ${musOpen.has(x.id) ? 'open' : ''}><summary>Muskeln</summary><div class="body">${musBlock(x, DAY_TONE[draft.day])}</div></details>${gr ? `<div class="trdd${grOff ? ' off' : ''}"><b>Griff</b>${ddBtn(GRIPS[gr], `id="ddg-${i}" data-act="tr-grip" data-i="${i}" aria-label="Griff: ${gripLabel(gr)}${grOff ? ', nach dem ersten Satz fest' : ', ändern'}"`, grOff)}</div>` : ''}</div>
    ${x.type === 'kg' && it.cfg ? `<div class="cfgbox glass" data-rim><span class="eyebrow">Einheit</span><span class="uswitch" role="group" aria-label="Einheit für ${esc(x.name)}"><button type="button" data-act="unit-ex" data-i="${i}" data-v="kg" aria-pressed="${u === 'kg'}">KG</button><button type="button" data-act="unit-ex" data-i="${i}" data-v="lb" aria-pressed="${u === 'lb'}">LB</button></span>
      ${gs.length > 1 ? `<span class="eyebrow">Gerät</span><div class="ddw">${ddBtn(gearO(g), `id="ddc-${i}" data-act="tr-gear" data-i="${i}"`)}</div>` : ''}
      ${usesEmpty(x) ? `<span class="eyebrow">Leergewicht</span>${baseChip(x, i, true)}` : ''}
      ${aimOf() === 'aus' && !draft.edit ? `<span class="eyebrow">Satzart</span><span class="uswitch" role="group" aria-label="Satzart für ${esc(x.name)}"><button type="button" data-act="exmode" data-i="${i}" data-v="t" aria-pressed="${!!x.kt}">Zeit</button><button type="button" data-act="exmode" data-i="${i}" data-v="r" aria-pressed="${!x.kt}">Wdh.</button></span>` : ''}</div>` : ''}
    ${it.sets.length ? `<div class="sets ${x.type}${x.kt ? ' kt' : ''}${x.type === 'ca' ? ' ca' + (caF(x).length + 1) : ''}">${it.cfg && usesEmpty(x) ? '' : baseChip(x, i)}${cols}${warm}${rows}</div>` : ''}
    <div class="cardacts"><button class="addset" data-act="addset" data-i="${i}">+ Satz</button><button class="addset" data-act="delset" data-i="${i}" ${it.sets.some(x => !x.done) ? '' : 'disabled'}>− Satz</button><span class="sp"></span>${it.removed ? '' : `<button class="addset" data-act="swap-open" data-i="${i}">${ICON.swap} ${draft.edit ? 'Tauschen' : 'Heute tauschen'}</button>`}</div>
    ${whyRow(it, i)}
    ${draft.edit ? (it.note ? `<label class="note"><span>Notiz</span><textarea id="note-${i}" data-note="${i}" rows="2">${esc(it.note)}</textarea></label>` : '') : notesBlock(x.id, draft.plan === 'mine' ? 'mine' : 'crew') + noteInput(it, i)}
    ${!draft.edit ? '' : it.ask ? `<div class="btnrow"><button class="btn small danger" data-act="ed-rmex-yes" data-i="${i}">${esc(x.name)} entfernen</button><button class="btn small ghost" data-act="ed-rmex-no" data-i="${i}">Abbrechen</button></div>` : `<button class="lnk danger-t" data-act="ed-rmex" data-i="${i}" style="align-self:flex-start">Übung aus dem Training entfernen</button>`}
  </article>`;
}
/* ---------- 3.12: Supersatz im Training ----------
   Zwei Übungen direkt untereinander mit gleicher Kennung (ex.ss) teilen sich eine Karte. Reihenfolge: A und B je Runde, dann Pause.
   Bewertet wird nach B, beide zusammen. Gegenspieler im Supersatz schaffen etwa gleich viel bei rund einem Drittel weniger Zeit
   (Burke et al., SportRxiv 419; Metaanalyse Weakley et al. 2025, PMC12011898), gleicher Muskel deutlich weniger Wiederholungen. */
const ssPair = i => { const l = draft ? draft.items : [], a = l[i]; if (!a || !a.ex.ss || a.removed) return -1; const ok = k => l[k] && l[k].ex.ss === a.ex.ss && !l[k].removed; return ok(i + 1) ? i : ok(i - 1) ? i - 1 : -1; };
const cardOf = i => { const a = ssPair(i); return a >= 0 ? a : i; };
const cardHtml = i => { const a = ssPair(i); return a < 0 ? exCard(draft.items[i], i) : a === i ? ssCard(i) : ''; };
// Alle Sätze in der Reihenfolge, in der sie gemacht werden
function trainSeq() {
  const out = []; draft.items.forEach((it, i) => { const a = ssPair(i); if (a < 0) it.sets.forEach((z, j) => out.push({ i, j })); else if (a === i) { const n = Math.max(it.sets.length, draft.items[i + 1].sets.length); for (let j = 0; j < n; j++) [i, i + 1].forEach(k => { if (draft.items[k].sets[j]) out.push({ i: k, j }); }); } });
  return out;
}
function ssCard(ia) {
  const its = [draft.items[ia], draft.items[ia + 1]], ed = !!draft.edit, N = Math.max(its[0].sets.length, its[1].sets.length);
  // Beide gemacht, aber noch nicht bewertet (z. B. App neu geöffnet): Bewertung steht wieder da
  if (!ed && !RATE) { for (let j = 0; j < N; j++) { const q = [0, 1].filter(k => its[k].sets[j]); if (q.every(k => its[k].sets[j].done) && q.some(k => !its[k].sets[j].f)) { RATE = { i: ia, j, is: q.filter(k => !its[k].sets[j].f).map(k => ia + k), ss: true, shown: true }; break; } } }
  const nx = ed ? null : trainSeq().find(o => (o.i === ia || o.i === ia + 1) && !draft.items[o.i].sets[o.j].done);
  const fresh = !ed && its.every(t => t.sets.every(z => !z.done)), wOpen = fresh ? [0, 1].find(k => hasWarmup(its[k]) && !its[k].wu[0]) : null;
  const P = its.map((t, k) => exCard(t, ia + k, { ab: 'AB'[k], on: nx && nx.i === ia + k && wOpen == null ? nx.j : -1, won: wOpen === k }));
  const sub = (t, k) => { const x = t.ex, g = xg(x), gr = gripOf(x); return [g && g !== 'bw' ? gearLabel(g) : '', gr ? gripLabel(gr) : '', `${x.min}–${x.max}${P[k].unit || ' Wdh.'}`].filter(Boolean).join(' · '); };
  const head = its.map((t, k) => { const x = t.ex, gr = gripOf(x), off = !ed && t.sets.some(z => z.done); return `<div class="ssx"><span class="abx">${'AB'[k]}</span><h3>${esc(x.name)}</h3><span class="tgt">${esc(sub(t, k))}</span>${gr ? `<button type="button" class="gripb" id="ddi-${ia + k}" data-act="ss-grip" data-i="${ia + k}" aria-label="Griff ${esc(x.name)}: ${gripLabel(gr)}${off ? ', nach dem ersten Satz fest' : ', ändern'}" ${off ? 'disabled' : 'aria-haspopup="listbox"'}>${GRIPS[gr][1]}${off ? ICON_LOCK14 : ICON.down}</button>` : ''}</div>`; }).join('');
  const hints = ed ? '' : ssHints(ia);
  const warm = P.some(p => p.warm) ? `<div class="ssr"><div class="rh"><b class="all">Aufwärmen</b></div>${P.map(p => p.warm).join('')}</div>` : '';
  const kgL = its[0].ex.type === 'kg' ? P[0].u : its[1].ex.type === 'kg' ? P[1].u : its.some(t => t.ex.type === 'bw') ? '± kg' : '', wl = its.every(t => t.ex.type === 'time' || t.ex.kt) ? 'Sek.' : 'Wdh.';
  const rounds = Array.from({ length: N }, (v, j) => { const rt = RATE && RATE.j === j && rateIs().some(k => k === ia || k === ia + 1);
    return `<div class="ssr"><div class="rh">${rt ? `<b class="all">Runde ${j + 1} · Wie viele waren noch drin?</b>` : `<b>Runde ${j + 1}<i>${kgL}</i></b><span class="r">${wl}</span><span></span>`}</div>${P.map(p => p.rows[j] || '').join('')}</div>`; }).join('');
  const lastOpen = N > 1 && its.every(t => !t.sets[N - 1] || !t.sets[N - 1].done);
  const foot = ed ? `<div class="cardacts"><button class="addset" data-act="ss-add" data-i="${ia}">+ Runde</button><button class="addset" data-act="ss-del" data-i="${ia}" ${lastOpen ? '' : 'disabled'}>− Runde</button><span class="sp"></span><button class="addset" data-act="ss-cut" data-i="${ia}">${ICON_CUT}Supersatz trennen</button></div>${its[0].ask ? `<div class="btnrow"><button class="btn small danger" data-act="ss-rm-yes" data-i="${ia}">Beide entfernen</button><button class="btn small ghost" data-act="ed-rmex-no" data-i="${ia}">Abbrechen</button></div>` : `<button class="lnk danger-t" data-act="ed-rmex" data-i="${ia}" style="align-self:flex-start">Supersatz aus dem Training entfernen</button>`}`
    : `<div class="cardacts"><span class="sp"></span><button class="addset" data-act="ss-cut" data-i="${ia}">${ICON_CUT}Heute getrennt machen</button></div>`;
  return `<article class="ex glass sscard ${its.every(t => t.sets.every(z => z.done)) ? 'done' : ''}" data-card="${ia}" data-swaphint="">
    <div class="sshead"><span class="ssl">${ICON_LINK}Supersatz · ${N} ${N === 1 ? 'Runde' : 'Runden'}</span>${head}${hints}</div>${warm}${rounds}${foot}</article>`;
}
// Nur was heute anders ist: Pause, Reihenfolge, erstes Mal, leichter. Steigerungen in einer Zeile.
function ssHints(ia) {
  const its = [draft.items[ia], draft.items[ia + 1]], out = [];
  if (draft.deload) return `<div class="exhint">${whyText(DELOAD_HINT, its[0])}</div>`;
  if (its[0].ssh) out.push(`<div class="exhint"><span><b>${esc(its[0].ssh.b)}</b> ${esc(its[0].ssh.t)}</span>${its[0].ssh.swap ? `<div class="btnrow"><button class="btn small" data-act="ss-swap" data-i="${ia}">Reihenfolge tauschen</button></div>` : ''}</div>`);
  its.forEach((t, k) => {
    const u = unitOf(t.ex), R = s => uText(s, u).replace(/\bSatz (?=\d)/g, 'Runde '), ab = `<span class="abx">${'AB'[k]}</span>`, ups = t.sets.map((z, j) => ({ z, j })).filter(o => o.z.lab && o.z.mk === 'up');
    if (!t.hint || t.ssq) return;
    if (ups.length && t.kind === 'up') { const L = ups[0].z.lab, same = ups.every(o => o.z.lab === L); out.push(`<div class="exhint ssh">${ab}<span><b>Runde ${setRange(ups.map(o => o.j))} ${same ? esc(R(L.replace(/^[↑↓]\s*/, ''))) : 'schwerer'}</b></span></div>`); }
    else if (t.phase || ['new', 'up', 'down', 'backoff', 'gap', 'plateau'].includes(t.kind)) out.push(`<div class="exhint ssh">${ab}${R(whyText(t.hint, t, u))}</div>`);
  });
  return out.join('');
}
/* Trainer im Supersatz: verglichen wird nur mit Supersätzen derselben beiden Übungen. Bricht die zweite Übung ein, während die erste hält,
   fehlt meist Erholung, nicht Kraft: erst +30 s Pause, dann die Reihenfolge tauschen, erst danach greift die normale Gewichtsregel.
   Zahlen sind Startwerte ohne direkten Studienbeleg. Trainieren beide denselben Muskel, rechnet B mit 2 Wiederholungen weniger. */
function ssStage(ia) {
  const a = draft.items[ia], b = draft.items[ia + 1], p = cfg.me; [a, b].forEach(t => { t.ssx = 0; t.ssq = 0; }); a.ssh = null;
  if (draft.edit || draft.deload || [a, b].some(t => t.sets.some(z => z.done || z.man || int(z.r)))) return;
  const main = t => new Set(musOf(t.ex).p), ma = main(a), same = [...main(b)].some(k => ma.has(k));
  if (same && ['kg', 'bw'].includes(b.ex.type) && b.ex.min > 3) { const mn = b.ex.min, n = newItem({ ...b.ex, min: mn - 2 }, false, true); n.ex.min = mn; n.sets.forEach(z => { if (z.t) z.t = Math.max(1, Math.min(z.t, mn)); }); Object.assign(b, { sets: n.sets, hint: n.hint, kind: n.kind, phase: n.phase, vd: n.vd }); }
  const H = t => normalSessions(p, t.ex.id, etype(t.ex), xk(t.ex)).filter(h => h.aim === aimOf(p)), hb = H(b), L = H(a).map(h => ({ A: h, B: hb.find(q => q.wid === h.wid && q.ss && q.ss.w === a.ex.id && h.ss.w === b.ex.id) })).filter(o => o.B);
  if (!L.length) return;
  const low = (h, mn) => { const s = h.sets.filter(z => int(z.r) > 0); return s.length > 1 && int(s[0].r) >= mn && int(s[s.length - 1].r) < mn; }, holds = (h, mn) => h.sets.every(z => int(z.r) >= mn);
  // zweite Übung dieses Trainings eingebrochen, erste gehalten?
  const bad = o => { const bSec = o.B.ss.k === 'b', s = bSec ? [o.B, b] : [o.A, a], f = bSec ? [o.A, a] : [o.B, b]; if (isTimed(s[1].ex.type)) return null; return low(s[0], s[1].ex.min - (same ? 2 : 0)) && holds(f[0], f[1].ex.min) ? s : null; };
  let n = 0; for (let k = L.length - 1; k >= 0 && bad(L[k]); k--) n++;
  const last = L[L.length - 1], x0 = (last.A.ss && last.A.ss.x) || 0, c = n ? bad(last) : null;
  a.ssx = b.ssx = x0;
  if (!c) return;
  const t = c[1], rr = c[0].sets.filter(z => int(z.r) > 0).length, keep = () => { const ls = c[0].sets.filter(z => int(z.r) > 0); t.ssq = 1; t.sets.forEach((z, j) => { const q = ls[j] || ls[ls.length - 1]; if (['kg', 'bw'].includes(t.ex.type)) { z.w = num(q.w) ? fmtIn(Math.abs(num(q.w))) : ''; z.neg = num(q.w) < 0; } z.mk = ''; z.lab = ''; z.ph = null; }); };
  if (n === 1 && !x0) { a.ssx = b.ssx = 30; keep(); a.ssh = { b: 'Pause +30 s:', t: `${t.ex.name} brach in Runde ${rr} ein. Gewicht bleibt, dafür heute mehr Pause nach der Runde.` }; }
  else if (n <= 2 && t === b) { a.ssx = b.ssx = 30; keep(); a.ssh = { b: 'Reihenfolge tauschen:', t: `${t.ex.name} brach trotz längerer Pause ein. Mach die Übung heute zuerst, das Gewicht bleibt.`, swap: 1 }; }
}
const ssStageAll = () => draft.items.forEach((t, i) => { if (ssPair(i) === i) ssStage(i); });
const ssRest = (ia, j) => { const q = [draft.items[ia], draft.items[ia + 1]]; return Math.max(...q.map(t => restSec(t.ex))) + (q[0].ssx || 0) + (q.some(t => t.sets[j] && t.sets[j].f === 'lim') ? 30 : 0); };
// Satz im Supersatz abgehakt: fehlt der Partner, geht es ohne Pause weiter, sonst läuft die Pause und beide werden bewertet
function ssTick(i, j, f) {
  const ia = ssPair(i), s = draft.items[i].sets[j], is = [ia, ia + 1].filter(k => draft.items[k].sets[j]);
  s.done = true; s.f = f || '';
  if (is.every(k => draft.items[k].sets[j].done)) { const o = is.filter(k => !draft.items[k].sets[j].f); restStart(i, j); if (o.length) { rateOpen(ia, j, { is: o, last: i, ss: true }); return; } }
  saveDraft(); rerenderCard(i);
}
function ssCut(ia) {
  const q = [draft.items[ia], draft.items[ia + 1]]; RATE = null; q[0].ask = false;
  q.forEach((t, k) => { delete t.ex.ss; t.ssx = 0; t.ssq = 0; t.ssh = null; if (draft.edit) return; t.cut = 1;
    if (!t.sets.some(z => z.done || int(z.r))) { const keep = { note: t.note, cnote: t.cnote, nscope: t.nscope, swappedFrom: t.swappedFrom, swapBy: t.swapBy, extra: t.extra, og: t.og, cut: 1, wu: t.wu }; Object.assign(t, newItem(t.ex, draft.deload, true), keep); } });
  q.forEach(t => t.sets.forEach(z => { if (z.done && !z.f && !draft.edit) z.done = false; }));
  saveDraft(); render();
}
function ssSwap(ia) {
  const a = draft.items[ia], b = draft.items[ia + 1], id = a.ex.id, bid = b.ex.id;
  planDayEdit(draft.day, ex => { const k = ex.findIndex((x, n) => x.ss && x.id === id && ex[n + 1] && ex[n + 1].ss === x.ss && ex[n + 1].id === bid); if (k >= 0) ex.splice(k, 2, ex[k + 1], ex[k]); }, 'mine');
  a.ssh = null; draft.items.splice(ia, 2, b, a); b.ssx = a.ssx = 30; b.ssh = null; saveDraft(); render(); toast('Reihenfolge getauscht, auch im Plan');
}
// 3.9: Begründung unter dem Übungsnamen, der erste Satzteil hervorgehoben
function whyText(t, it, u) {
  t = String(t);
  // 3.10: Einstieg als eigene fette Zeile über dem Hinweis
  if (it && it.phase) { const p = it.phase; it = { ...it, phase: '' }; return `<b>${esc(p)}</b>${whyText(t, it, u)}`; }
  // Vorne fett, was heute anders ist: „Satz 3 +2,5 kg:“ aus den Stufen der Sätze, sonst ein vorhandenes „…:“
  const ups = it ? it.sets.map((z, j) => ({ z, j })).filter(o => o.z.lab && (o.z.mk === 'up' || o.z.mk === 'down')) : [];
  if (ups.length) {
    const lab = uText(ups[0].z.lab.replace(/^[↑↓]\s*/, ''), u), same = ups.every(o => o.z.lab === ups[0].z.lab);
    return `<span><b>Satz ${setRange(ups.map(o => o.j))}${same ? ' ' + esc(lab) : ''}:</b> ${esc(t)}</span>`;
  }
  // 3.9.3: Label und Text in einer Zeile (eigener Span, sonst trennt das Flex-Layout sie)
  const m = t.match(/^(.{4,60}?:)(\s|$)/);
  return m ? `<span><b>${esc(m[1])}</b>${esc(t.slice(m[1].length))}</span>` : esc(t);
}
// 3.9: Vorschläge beim Einheitenwechsel auf ganze Scheiben der neuen Einheit runden (nur unberührte Sätze)
function snapSets(it) {
  const x = it.ex; if (!isPlated(x)) return;
  const u = unitOf(x), g = Math.min(...myPlates(u));
  it.sets.forEach(z => { if (z.done || z.man || z.w === '' || z.w == null) return; const side = num(wDisp(z.w, x)); z.w = wStore(fmtIn(Math.round(side / g) * g), x); });
}
// 3.9.3: drei Icons statt vier: Langhantel, SZ-Stange (Welle nach Foto, W1) und Ladedorn (Smith und Maschine mit Scheiben, Leergewicht)
const gearIco = g => (g === 'smith' ? GEAR_SVG.smith : ICON[{ lh: 'gLh', sz: 'gSz', pm: 'gMa' }[g]]);   // 3.12: Smith hat ein eigenes Zeichen
// 3.9: Chip im Satzblock: Stange bzw. Leergewicht ist im Gesamtgewicht eingerechnet
// 3.9.3: Leergewicht: „Leergewicht bekannt? Eintragen“ nur bis beantwortet, danach „… kg Leergewicht eingerechnet“ oder kein Chip.
// Im Einstellen-Feld (box) bleibt der Chip immer, damit man das Leergewicht nachträglich eintragen oder ändern kann (auch beim Bearbeiten).
function baseChip(x, i, box) {
  if (!isPlated(x)) return '';
  const g = gearOf(x), u = unitOf(x), ic = `<span class="bc">${gearIco(g)}</span>`, cl = box ? 'bchip wide' : 'bchip full';
  if (!usesEmpty(x)) return `<span class="${cl}">${ic}<span class="t"><b>${fmtU(barW(g), u)}</b> bereits eingerechnet</span></span>`;
  const e = emptyOf(emptyKey(x));
  if (!e) return `<button type="button" class="${cl} ask" data-act="empty-open" data-i="${i}">${ic}<span class="t"><b>Leergewicht bekannt?</b></span><span class="bpill">Eintragen</span></button>`;
  if (e.kg == null) return box ? `<button type="button" class="${cl}" data-act="empty-open" data-i="${i}">${ic}<span class="t">Kein Leergewicht · <b class="tn">ändern</b></span></button>` : '';
  return `<button type="button" class="${cl}" data-act="empty-open" data-i="${i}">${ic}<span class="t"><b>${fmtU(e.kg, u)}</b> Leergewicht eingerechnet</span></button>`;
}
// 3.9.3: Geräte-Chips (kurz) im Einstellen-Feld und in der Frage „An welchem Gerät trainierst du?“
const GEAR_CHIP = { lh: 'Langhantel', sz: 'SZ-Stange', smith: 'Smith', kh: 'Kurzhantel', kb: 'Kettlebell', pm: 'Scheiben', st: 'Steckgewicht', ca: 'Kabel', bw: 'Körpergewicht' };
const GEAR_SEEN = new Set(LS.get('gear.seen', []));
const GEAR_HELP = { lh: 'Lange Stange, Scheiben auf beiden Seiten', sz: 'Kurze, gewellte Stange', smith: 'Stange in Führungsschienen, oft mit Leergewicht', kh: 'Eine Hantel je Hand', kb: 'Kugel mit Griff', pm: 'Du steckst Scheiben auf, oft mit Leergewicht', st: 'Gewichtsblock mit Stecker', ca: 'Seilzug mit Griff, Seil oder Stange', bw: 'Ohne Zusatzgewicht' };
function gearHelpSheet(i) {
  const it = draft.items[i], x = it.ex, g = xg(x);
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><div class="sheet tone-${DAY_TONE[draft.day] || 'y'}" role="dialog" aria-modal="true" aria-label="Welches Gerät?">
    <div class="rowbetween"><span class="eyebrow">${esc(x.name)}</span><button type="button" class="iconbtn" data-act="mclose" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button></div>
    <h2>Welches Gerät?</h2>
    <p class="help" style="margin:0">Dieselbe Übung gibt es oft an verschiedenen Geräten, und die Gewichte sind dort nicht vergleichbar. Darum hat jede Geräte-Art ihren eigenen Verlauf.</p>
    <div class="gearlist">${gearsOf(x).map(k => `<button type="button" class="gearopt glass${k === g ? ' on' : ''}" data-act="ex-gear" data-i="${i}" data-v="${k}" data-close="1"><span class="gi">${GEAR_SVG[k]}</span><span><b>${esc(GEAR_CHIP[k])}</b><span class="small muted">${esc(GEAR_HELP[k])}</span></span></button>`).join('')}</div>
    <span class="small muted">Beim ersten Mal an einer neuen Art schlägt BUILT einen vorsichtigen Start vor. Ändern kannst du es jederzeit über das Einstellen-Icon.</span>
    <button type="button" class="btn primary" data-act="mclose">Verstanden</button>
  </div></div>`;
}
// 3.12: Griff wählen. Gilt nur heute, mit „In Plan übernehmen“ auch im Plan. Nach dem ersten Satz fest (eigener Verlauf je Griff).
function planSlot(it) {
  if (!draft || draft.edit || it.swappedFrom || it.extra) return -1;
  return (planOf(cfg.me, draft.plan === 'mine' ? 'mine' : 'crew')[draft.day] || EMPTY_DAY).exercises.findIndex(x => x.id === it.ex.id && gripOf(x) === it.og);
}
function gripMenu(i, w) {
  const it = draft.items[i], x = it.ex, sel = w ? `#ddi-${i}` : `#ddg-${i}`;
  ddOpen({ sel, w, on: gripOf(x), rows: gripRows(x), plan: planSlot(it) >= 0 ? { on: false, who: 'me', crew: draft.plan !== 'mine' && hasCrew() && !x.personal } : null, pick: k => setGrip(i, k), commit: P => gripToPlan(i, P) });
}
function setGrip(i, gr) {
  const it = draft.items[i], x = { ...it.ex, grip: gr }; delete x.mg;
  if (draft.edit || it.sets.some(z => z.done)) it.ex = x;
  else { const keep = { note: it.note, cnote: it.cnote, nscope: it.nscope, swappedFrom: it.swappedFrom, swapBy: it.swapBy, extra: it.extra, cfg: it.cfg, og: it.og }, n = it.sets.length, add = it.sets.filter(z => z.add).length, rm = it.rm; Object.assign(it, newItem(x, draft.deload, true), keep); if (!add && !(rm || []).length && it.sets.length !== n) it.sets.length = Math.min(n, it.sets.length); }
  saveDraft(); rerenderCard(i);
}
// Griff im Plan ändern: für die Crew (gemeinsames Feld) oder nur für mich (Abweichung)
function planGrip(k, day, id, from, to, who) {
  const cur = planOf(cfg.me, k)[day], n = cur ? cur.exercises.findIndex(x => x.id === id && gripOf(x) === from) : -1; if (n < 0 || from === to) return 0;
  if (cur.exercises.some((x, j) => j !== n && x.id === id && gripOf(x) === to)) { toast(`${cur.exercises[n].name} steht mit ${gripLabel(to)} schon an diesem Tag.`); return 0; }
  planDayEdit(day, ex => { const x = ex[n]; if (who === 'me' && k === 'crew' && !x.personal) { if (gripCanon(x, to) === gripCanon(x, x.grip)) delete x.mg; else x.mg = to; } else { const c = gripCanon(x, to); if (c) x.grip = c; else delete x.grip; delete x.mg; } }, k);
  return 1;
}
function gripToPlan(i, P) {
  const it = draft.items[i], to = gripOf(it.ex), k = draft.plan === 'mine' ? 'mine' : 'crew';
  if (to === it.og || !planGrip(k, draft.day, it.ex.id, it.og, to, P.crew ? P.who : 'crew')) return;
  it.og = to; saveDraft(); toast(`${gripLabel(to)} steht jetzt im Plan${P.crew && P.who === 'crew' ? ', auch für deine Crew' : ''}.`);
}
// Gerät wechseln. Ohne Einträge am bisherigen Gerät: einfach übernehmen. Mit Einträgen: fragen, ob es ein Fehler war.
const grKey = x => { const k = gk(x); return k ? { gr: k } : {}; };
function setExGear(i, g, close) {
  const it = draft.items[i]; if (!it) return; const x = it.ex, old = xg(x);
  if (close) closeModal();
  if (g === old) return;
  const n = draft.edit ? 0 : gearN(cfg.me, x.id, old, gripOf(x));
  if (n) {
    $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><div class="sheet tone-${DAY_TONE[draft.day] || 'y'}" role="dialog" aria-modal="true" aria-label="Gerät ändern">
      <div class="rowbetween"><span class="eyebrow">${esc(x.name)}</span><button type="button" class="iconbtn" data-act="mclose" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button></div>
      <h2>Gerät ändern</h2>
      <p class="help" style="margin:0">Du hast ${esc(x.name)} schon ${n}× mit <b>${esc(GEAR_CHIP[old])}</b> eingetragen. Jetzt <b>${esc(GEAR_CHIP[g])}</b>.</p>
      <div class="btnrow col"><button type="button" class="btn primary" data-act="gear-fix" data-i="${i}" data-v="${g}">Korrigieren, Verlauf bleibt</button><button type="button" class="btn ghost" data-act="gear-today" data-i="${i}" data-v="${g}">Heute anderes Gerät</button></div>
    </div></div>`;
    return;
  }
  if (!draft.edit) addEvent('gear_pref', { exId: x.id, g, ...grKey(x) }, `${exName(x)}: ${gearLabel(g)}`);
  applyExGear(i, g);
}
function applyExGear(i, g) {
  const it = draft.items[i], x = { ...it.ex, gear: g };
  if (draft.edit || it.sets.some(z => z.done)) it.ex = x;
  else { const keep = { note: it.note, swappedFrom: it.swappedFrom, swapBy: it.swapBy, extra: it.extra, cfg: it.cfg, nscope: it.nscope }; const og = it.og, n = newItem(x, draft.deload, true); Object.assign(it, n, keep); it.og = og; }
  saveDraft(); rerenderCard(i);
}
// 3.9.2: Scheiben-Mentor zeigt die ganze Hantel, gedreht (Kamera schräg rechts vorn). Rechts auseinandergezogen,
// darunter je Scheibe eine Zahl auf einer Fläche (weiß, neu in Tagesfarbe). Maschine mit Scheiben: nur ein Ladedorn.
function plateSvg(list, u, one) {
  const kgEq = p => (u === 'lb' ? p / LB : p);
  const R = p => { const k = kgEq(p); return k >= 20 ? 66 : k >= 15 ? 58 : k >= 10 ? 50 : k >= 5 ? 39 : k >= 2.5 ? 32 : k >= 1.25 ? 26 : 22; };
  const T = p => { const k = kgEq(p); return k >= 20 ? 11 : k >= 10 ? 9 : k >= 5 ? 8 : 7; };
  const cy = 80, f = 0.42, cL = one ? 0 : 104, cR = one ? 34 : 200, o = [], line = 'rgba(255,255,255,.55)';
  const plate = (x, p, nw) => {
    const r = R(p), t = T(p), rx = r * f, s = nw ? 'var(--tone)' : '#fff', fill = nw ? 'color-mix(in srgb, var(--tone) 18%, #050505)' : '#080808';
    o.push(`<ellipse cx="${x - t}" cy="${cy}" rx="${rx}" ry="${r}" fill="#000" stroke="${s}" stroke-opacity=".4" stroke-width="1.1"/><rect x="${x - t}" y="${cy - r}" width="${t}" height="${2 * r}" fill="#000"/><line x1="${x - t}" y1="${cy - r}" x2="${x}" y2="${cy - r}" stroke="${s}" stroke-opacity=".7" stroke-width="1.1"/><line x1="${x - t}" y1="${cy + r}" x2="${x}" y2="${cy + r}" stroke="${s}" stroke-opacity=".7" stroke-width="1.1"/><ellipse cx="${x}" cy="${cy}" rx="${rx}" ry="${r}" fill="${fill}" stroke="${s}" stroke-width="1.5"/><ellipse cx="${x}" cy="${cy}" rx="${rx * 0.78}" ry="${r * 0.78}" fill="none" stroke="${s}" stroke-opacity=".25" stroke-width="1"/><ellipse cx="${x}" cy="${cy}" rx="${Math.max(2.5, rx * 0.2)}" ry="${Math.max(5, r * 0.2)}" fill="#000" stroke="${s}" stroke-opacity=".6" stroke-width="1"/><ellipse cx="${x}" cy="${cy}" rx="2.2" ry="5" fill="#0b0b0b" stroke="${line}" stroke-width="1"/>`);
  };
  const seg = (x1, x2) => { if (x2 - x1 > 0.5) o.push(`<rect x="${x1}" y="${cy - 5}" width="${x2 - x1}" height="10" fill="#0b0b0b"/><line x1="${x1}" y1="${cy - 5}" x2="${x2}" y2="${cy - 5}" stroke="${line}"/><line x1="${x1}" y1="${cy + 5}" x2="${x2}" y2="${cy + 5}" stroke="${line}"/>`); };
  if (one) {
    // Halterung des Ladedorns
    o.push(`<rect x="6" y="${cy - 30}" width="20" height="60" rx="3" fill="#0b0b0b" stroke="${line}" stroke-width="1"/>`);
  } else {
    // linke Seite ohne Zahlen, von außen nach innen gezeichnet
    const leftX = []; let x = cL - 5;
    list.forEach(l => { leftX.push(x); x -= T(l.p) + 1.5; });
    o.push(`<rect x="8" y="${cy - 5}" width="${cL - 8}" height="10" rx="2" fill="#0b0b0b" stroke="${line}" stroke-width="1"/>`);
    for (let k = list.length - 1; k >= 0; k--) plate(leftX[k], list[k].p, list[k].nw);
    seg(leftX[0], cL);
    o.push(`<ellipse cx="${cL}" cy="${cy}" rx="5" ry="12" fill="#0b0b0b" stroke="#fff" stroke-width="1.2"/>`);
    o.push(`<rect x="${cL + 3}" y="${cy - 3}" width="${cR - cL - 6}" height="6" rx="2" fill="#111" stroke="${line}" stroke-width="1"/>`);
    for (let g = cL + 18; g < cR - 18; g += 4) o.push(`<line x1="${g}" y1="${cy - 2}" x2="${g}" y2="${cy + 2}" stroke="rgba(255,255,255,.18)" stroke-width="1"/>`);
  }
  o.push(`<ellipse cx="${cR}" cy="${cy}" rx="5" ry="12" fill="#0b0b0b" stroke="#fff" stroke-width="1.2"/>`);
  // rechte Seite: auseinandergezogen, damit jede Zahlenfläche Platz hat
  const lw = p => fmtN(p).length * 7.8 + 14;
  let xr = cR + 6; const rightX = [];
  list.forEach((l, k) => {
    xr += T(l.p); rightX.push(xr); const nx = list[k + 1];
    if (nx) xr += Math.max(9, R(nx.p) * f - R(l.p) * f * 0.28 + 4, (lw(l.p) + lw(nx.p)) / 2 + 8 - T(nx.p));
  });
  const VW = Math.max(340, xr + R(list[list.length - 1].p) * f + 14), end = VW - 8;
  o.push(`<rect x="${cR + 5}" y="${cy - 5}" width="${end - cR - 5}" height="10" rx="2" fill="#0b0b0b" stroke="${line}" stroke-width="1"/>`);
  list.forEach((l, k) => {
    plate(rightX[k], l.p, l.nw);
    const nx = list[k + 1]; seg(rightX[k], nx ? rightX[k + 1] - T(nx.p) : end);
    if (!nx) o.push(`<rect x="${end - 1}" y="${cy - 5}" width="2" height="10" rx="1" fill="${line}"/>`);
  });
  // Zahlenreihe: Flächen mit Radius wie der Haken (14/46)
  list.forEach((l, k) => {
    const x = rightX[k], t = fmtN(l.p), w = lw(l.p), h = 22, yT = cy + 84, c = l.nw ? 'var(--tone)' : '#fff';
    o.push(`<line x1="${x}" y1="${cy + R(l.p) + 3}" x2="${x}" y2="${yT - h / 2}" stroke="${c}" stroke-opacity=".5" stroke-width="1"/><rect x="${x - w / 2}" y="${yT - h / 2}" width="${w}" height="${h}" rx="6.7" fill="${c}"/><text x="${x}" y="${yT + 1}" text-anchor="middle" dominant-baseline="middle" fill="#000" style="font: 700 13px var(--mono)">${t}</text>`);
  });
  return `<svg width="100%" viewBox="0 -26 ${VW} 230" style="max-width:${VW}px;overflow:visible" role="img" aria-label="Scheiben je Seite: ${list.map(o => fmtN(o.p) + (o.nw ? ' (neu)' : '')).join(', ')} ${u}">${o.join('')}</svg>`;
}
function mentorBody(i) {
  const it = draft.items[i], x = it.ex, u = unitOf(x), n = it.sets.length;
  // 3.9.1: Aufwärmsatz zählt als erster Schritt, solange er nicht abgehakt ist
  const wu = hasWarmup(it) && warmupKg(it) > 0, wuOpen = wu && !it.wu[0] && !it.sets.some(q => q.done);
  let j = it.sets.findIndex(z => !z.done); if (j < 0) j = n - 1;
  const z = wuOpen ? { w: fmtIn(warmupKg(it)), r: String(WARMUP[1]) } : it.sets[j], mine = lastAny(cfg.me, x.id, xk(x));
  const reps = int(z.r) || (z.t && !draft.deload ? 'mind. ' + z.t : draft.deload ? x.min : mine && mine.type === x.type && mine.sets[j] ? mine.sets[j].r : x.max);
  const segs = (wu ? [!!it.wu[0]] : []).concat(it.sets.map(q => q.done));
  const bar = `<div class="mprog" aria-label="${segs.filter(Boolean).length} von ${segs.length} Sätzen erledigt">${segs.map(d => `<i class="${d ? 'on' : ''}"></i>`).join('')}</div>`;
  const head = `<div class="rowbetween"><span class="eyebrow">${esc(x.name.replace(/\s*\([^)]*\)\s*$/, ''))} · ${wuOpen ? 'Aufwärmsatz' : `Satz ${j + 1} von ${n}`}</span><button type="button" class="iconbtn" data-act="mclose" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button></div>${bar}<h2 style="white-space:nowrap">Scheiben-Mentor</h2>`;
  const foot = `<a class="lnk" href="#studio" data-act="mclose" style="align-self:flex-start">Scheibensatz ändern</a>`;
  if (!num(z.w)) return `${head}<span class="small muted">Trag zuerst ein Gewicht für ${wuOpen ? 'Satz 1' : 'Satz ' + (j + 1)} ein. Dann zeigt der Mentor die Scheiben je Seite.</span>${foot}`;
  const pw = wuOpen ? null : j > 0 ? it.sets[j - 1].w : wu ? fmtIn(warmupKg(it)) : null;
  const cur = platesFor(z.w, x), prev = num(pw) ? platesFor(pw, x).plates.slice() : null;
  // 3.9.1: Umbau wie an der Stange: schwerste Scheibe innen. Alles ab der ersten Abweichung muss runter und neu drauf.
  let k = 0; if (prev) while (k < prev.length && k < cur.plates.length && prev[k] === cur.plates[k]) k++;
  const list = cur.plates.map((p, m) => ({ p, nw: !!prev && m >= k }));
  const on = prev ? cur.plates.slice(k) : [];
  const pm = gearOf(x) === 'pm';
  return `${head}<span class="mono mline"><span class="f2i">2x</span> ${fmtN(cur.side)} ${u} × ${esc(String(reps))} Wdh.</span>
    <span class="mono mtot">${usesEmpty(x) ? ((emptyOf(emptyKey(x)) || {}).kg == null ? 'Gesamt nur Scheiben' : 'Gesamt inkl. Leergewicht') : 'Gesamt inkl. Stange'} <b>${fmtU(r2(num(z.w)), u)}</b></span>
    ${list.length ? `<div class="mplates">${plateSvg(list, u, pm)}</div>` : `<div class="empty">${usesEmpty(x) ? 'Keine Scheiben, nur das Leergewicht.' : 'Keine Scheiben, nur die Stange.'}</div>`}
    ${cur.rest ? `<span class="small warn-t">Es bleiben ${fmtN(cur.rest)} ${u} je Seite, die dein Scheibensatz nicht hergibt.</span>` : ''}
    <span class="small muted">Je Seite, schwerste Scheibe zuerst. Mit jedem abgehakten Satz springt der Mentor zum nächsten.${prev && on.length ? ' Neu zu steckende Scheiben in Tagesfarbe.' : ''}</span>${foot}`;
}
function openMentor(i) {
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><div class="sheet tone-${DAY_TONE[draft.day] || 'y'} mentor" id="mentor" data-i="${i}" role="dialog" aria-modal="true" aria-label="Scheiben-Mentor">${mentorBody(i)}</div></div>`;
}
// 3.9: Leergewicht abfragen (Maschinen mit Scheiben). Crew-Wert wird angeboten, „Weiß ich nicht“ zählt nur die Scheiben.
const EMPTY_ASKED = new Set();
function emptySheet(i) {
  const it = draft.items[i], x = it.ex, u = unitOf(x), key = emptyKey(x), e = emptyOf(key), smith = key === '_smith';
  const nmx = smith ? 'Smith-Maschine' : x.name;
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet form tone-${DAY_TONE[draft.day] || 'y'}" id="emptyform" data-i="${i}" novalidate role="dialog" aria-modal="true">
    <div class="rowbetween"><span class="eyebrow">${esc(nmx)}${e ? '' : ' · zum ersten Mal'}</span><button type="button" class="iconbtn" data-act="mclose" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button></div>
    <h2>Leergewicht</h2>
    <p class="help" style="margin:0">${smith ? 'Die Stange der Smith-Maschine wiegt je nach Modell 7 bis 20 kg, das ist das <b>Leergewicht</b>.' : 'Bei vielen Maschinen mit Scheiben wiegt der Schlitten oder Hebel schon selbst etwas, das ist das <b>Leergewicht</b>.'} Es steht oft auf einem Schild am Gerät. Trägst du es ein, rechnet BUILT es ins Gesamtgewicht ein, so stimmt auch der Vergleich mit deiner Crew.${hasCrew() ? ' Es gilt für alle in deiner Crew an diesem Gerät.' : ''}</p>
    ${e && e.kg != null && e.by && e.by !== cfg.me ? `<div class="crewbox">${avatar(e.by, 36)}<b class="cbt"><span>Eingetragen von ${nm(e.by)}</span><br><span class="mono">${fmtU(e.kg, u)}</span></b></div>` : ''}
    <label>Leergewicht<span class="field"><input id="ew-in" inputmode="decimal" autocomplete="off" placeholder="z. B. ${smith ? (u === 'lb' ? '33' : '15') : u === 'lb' ? '110' : '50'}" value="${e && e.kg != null ? fmtIn(roundU(toU(e.kg, u), u)) : ''}" aria-label="Leergewicht in ${u}"><span>${u}</span></span></label>
    <div class="btnrow col"><button type="submit" class="btn primary">Speichern</button><button type="button" class="btn ghost" data-act="empty-unknown" data-i="${i}">Kein Leergewicht</button></div>
  </form></div>`;
}
function saveEmpty(x, kg, from) {
  rebaseDraft(() => addEvent('empty_w', { exId: x.id && x.type === 'kg' ? emptyKey(x) : x.id, kg, ...(from ? { from } : {}) }, kg == null ? `Leergewicht ${x.name}: unbekannt` : `Leergewicht ${x.name}: ${fmtN(kg)} kg`));
}
// Grund für + / − Satz: kleine Chips, optional. Ohne Auswahl gilt neutral.
function whyRow(it, i) {
  const out = [];
  if (it.rm && it.rm.length) out.push(`<div class="why" role="group" aria-label="Warum weniger Sätze?"><span class="eyebrow">${it.sets.length ? '' : 'Alle '}${it.rm.length} ${it.rm.length === 1 ? 'Satz' : 'Sätze'} ausgelassen · warum?</span><div class="chips scroll">${Object.entries(REM_WHY).map(([k, v]) => `<button class="pchip" data-act="why-rm" data-i="${i}" data-v="${k}" aria-pressed="${it.rm[it.rm.length - 1] === k}">${v}</button>`).join('')}</div></div>`);
  const added = it.sets.filter(s => s.add);
  if (added.length) { const la = added[added.length - 1]; out.push(`<div class="why" role="group" aria-label="Warum mehr Sätze?"><span class="eyebrow">${added.length} ${added.length === 1 ? 'Satz' : 'Sätze'} mehr · warum?</span><div class="chips scroll">${Object.entries(ADD_WHY).map(([k, v]) => `<button class="pchip" data-act="why-add" data-i="${i}" data-v="${k}" aria-pressed="${la.a === k}">${v}</button>`).join('')}</div></div>`); }
  return out.join('');
}
/* ---------- Timer für Zeit-Übungen ----------
   Die Restzeit wird aus dem Startzeitpunkt berechnet. Sie stimmt also auch nach gesperrtem Bildschirm,
   einem Sync oder einem Neuladen der App (der Timer steht im gespeicherten Training). */
let TIMER = null, tmrTO = 0, audioCtx = null;
/* 3.9.6: Satzpause. Läuft nach dem Abhaken auf dem Haken des nächsten offenen Satzes (auch in der nächsten Übung).
   Dauer je Bewegung: schwere Grundübungen 3:00, andere Mehrgelenk- und Maschinenübungen 2:00, Isolation 1:30,
   nach „Limit“ +30 s (Schoenfeld et al. 2016, Grgic et al. 2017: längere Pausen bei schweren Mehrgelenkübungen). */
const REST_HEAVY = new Set(['kniebeugen', 'frontkniebeugen', 'kreuzheben', 'rdl', 'bankdruecken', 'kh-bankdruecken', 'lh-schraegbank', 'enges-bankdruecken', 'klimmzuege', 'klimmzuege-eng', 'lh-rudern', 't-bar-rudern', 'schulterdruecken', 'military-press', 'beinpresse', 'hackenschmidt', 'hip-thrust']);
const REST_ISO = new Set(['kabelflys', 'butterfly', 'kh-flys', 'pullover', 'kabel-pullover', 'ueberkopf-trizeps', 'trizeps-seil', 'trizeps-stange', 'french-press', 'kickbacks', 'seitheben', 'seitheben-kabel', 'frontheben', 'reverse-flys', 'facepulls', 'shrugs', 'sz-curls', 'kh-curls', 'hammer-curls', 'schraegbank-curls', 'konzentrationscurls', 'kabel-curls', 'scott-curls', 'reverse-curls', 'handgelenk-curls', 'beinstrecker', 'beinbeuger', 'beinbeuger-sitzend', 'abduktoren', 'adduktoren', 'wadenheben', 'wadenheben-sitzend', 'hyperextensions', 'beinheben', 'knieheben', 'plank', 'seitstuetz', 'crunches', 'kabel-crunch', 'russian-twist', 'ab-wheel', 'pallof', 'holzhacker']);
function restSec(x, f, aim = aimOf()) {
  const id = REST_HEAVY.has(x.id) || REST_ISO.has(x.id) ? x.id : (x.from && x.from.id) || x.id;
  const R = AIM_REST[aim] || AIM_REST.muskel;   // 3.10: Pause je Ziel
  const base = REST_HEAVY.has(id) ? R[0] : REST_ISO.has(id) || x.type === 'tr' || x.type === 'time' ? R[2] : R[1];
  return base + (f === 'lim' ? 30 : 0);
}
let RATE = null, restTO = 0;   // RATE = offene Bewertung { i, j, is: [Übungen], ss, last }
const rateIs = () => (RATE ? RATE.is || [RATE.i] : []);
function rateOpen(i, j, o = {}) {
  RATE = { i, j, ...o }; saveDraft(); rerenderCard(i);
  requestAnimationFrame(() => { const m = document.querySelectorAll('.rmask'); if (m.length) requestAnimationFrame(() => { m.forEach(x => x.classList.add('open')); if (RATE) RATE.shown = true; }); });
}
// Solange die Bewertung offen ist, reagiert nur sie. 3.12: Daneben tippen schließt sie nicht mehr, dafür blinkt der Rand der Stufen einmal in Tagesfarbe.
// Abbrechen geht nur über den Akku.
let blinkTO = 0;
function rateBlink() {
  const m = document.querySelectorAll('.rmask'); clearTimeout(blinkTO); m.forEach(x => x.classList.add('blinkt'));
  blinkTO = setTimeout(() => document.querySelectorAll('.rmask').forEach(x => x.classList.remove('blinkt')), 420);
}
['pointerdown', 'mousedown', 'touchstart', 'click'].forEach(type => document.addEventListener(type, e => {
  if (!RATE) return;
  const rows = rateIs().map(i => document.querySelector(`[data-row="${i}-${RATE.j}"]`)).filter(Boolean);
  if (!rows.length) { RATE = null; return; }
  if (rows.some(row => { const m = row.querySelector('.rmask'), c = row.querySelector('.check'); return (m && m.contains(e.target)) || (c && c.contains(e.target)); })) return;
  if (e.cancelable) e.preventDefault(); e.stopPropagation();
  if (type === 'pointerdown') rateBlink();
}, { capture: true, passive: false }));
const restOf = () => (draft && !draft.edit && draft.rest) || null;
function restLeft() { const r = restOf(); return r ? Math.max(0, r.total - (Date.now() - r.start) / 1000) : 0; }
function restNext(i, j) {
  const q = trainSeq(), n = q.findIndex(o => o.i === i && o.j === j);
  return q.slice(n + 1).find(o => !draft.items[o.i].sets[o.j].done) || null;
}
const restTotal = (i, j) => { const a = ssPair(i); return a >= 0 ? ssRest(a, j) : restSec(draft.items[i].ex, draft.items[i].sets[j].f); };
function restStart(i, j) {
  const old = restOf(); restClear(false);
  const n = restNext(i, j); if (!n) { if (old) rerenderCard(old.i); return; }
  draft.rest = { i: n.i, j: n.j, fi: i, fj: j, total: restTotal(i, j), start: Date.now() };
  saveDraft(); if (old && old.i !== n.i) rerenderCard(old.i); if (n.i !== i) rerenderCard(n.i); restTick();
}
function restClear(render = true) {
  clearTimeout(restTO); const r = draft && draft.rest; if (!r) return;
  draft.rest = null; saveDraft(); if (render) rerenderCard(r.i);
}
const REST_PATH = 'M23 .75H32.25A13.25 13.25 0 0 1 45.25 14V32A13.25 13.25 0 0 1 32 45.25H14A13.25 13.25 0 0 1 .75 32V14A13.25 13.25 0 0 1 14 .75H23Z';
function restTick() {
  clearTimeout(restTO); const r = restOf(); if (!r) return;
  const left = restLeft();
  if (left <= 0) { try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {} restClear(); return; }
  const p = document.getElementById('rest-p'), t = document.getElementById('rest-t');
  if (p) p.setAttribute('stroke-dashoffset', String(-(1 - left / r.total)));
  if (t) t.textContent = fmtClock(left);
  restTO = setTimeout(restTick, 250);
}
const tmrFieldOf = it => (it.ex.type === 'time' || it.ex.kt ? 'r' : 'w');
function tmrLeft() { if (!TIMER) return 0; return Math.max(0, TIMER.total - TIMER.acc - (TIMER.paused ? 0 : (Date.now() - TIMER.start) / 1000)); }
function fmtClock(sec) { const v = Math.max(0, Math.ceil(sec)); return Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0'); }
function tmrSave() { if (draft) { draft.tmr = TIMER ? { ...TIMER } : null; saveDraft(); } }
function audioOn() { try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) { audioCtx = null; } }
function beep() {
  try {
    audioOn(); if (!audioCtx) throw 0;
    const t0 = audioCtx.currentTime;
    [0, 0.25, 0.5].forEach(o => { const os = audioCtx.createOscillator(), g = audioCtx.createGain(); os.frequency.value = 880; g.gain.setValueAtTime(0.0001, t0 + o); g.gain.exponentialRampToValueAtTime(0.35, t0 + o + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + o + 0.2); os.connect(g); g.connect(audioCtx.destination); os.start(t0 + o); os.stop(t0 + o + 0.22); });
  } catch (e) {}
  try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
}
// 3.9.9.3: Töne für den Seitenwechsel, bewusst anders als der Abschluss (dreimal hoch): fallend = wechseln, Ticks = gleich geht es los, steigend = rechte Seite
function tone(f1, f2, dur = 0.35, vol = 0.3) {
  try {
    audioOn(); if (!audioCtx) return;
    const t0 = audioCtx.currentTime, os = audioCtx.createOscillator(), g = audioCtx.createGain();
    os.frequency.setValueAtTime(f1, t0); os.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    os.connect(g); g.connect(audioCtx.destination); os.start(t0); os.stop(t0 + dur + 0.02);
  } catch (e) {}
}
// Phase einer Halteübung je Seite: 0 links, 1 Wechsel, 2 rechts
function tmrPhase() {
  if (!TIMER || !TIMER.side) return null;
  const T = TIMER.side, e = TIMER.total - tmrLeft();
  if (e < T) return { k: 0, label: 'Linke Seite', left: T - e };
  if (e < T + SIDE_SWITCH) return { k: 1, label: 'Wechsel', left: T + SIDE_SWITCH - e };
  return { k: 2, label: 'Rechte Seite', left: TIMER.total - e };
}
function tmrStart(i, j) {
  const it = draft.items[i], f = tmrFieldOf(it);
  if (TIMER) tmrStop();
  it.sets.forEach((st_, k) => readSetInputs(i, k));
  const ph = document.getElementById(`${f}-${i}-${j}`);
  let total = int(it.sets[j][f]) || (f === 'w' || it.ex.type === 'time' || it.ex.kt ? int(it.tt) : 0) || int(ph && ph.placeholder) || it.ex.min;
  const side = it.ex.type === 'time' && SIDE_HOLD.has(it.ex.id) ? total : 0;
  if (side) total = side * 2 + SIDE_SWITCH;
  audioOn();
  TIMER = { i, j, f, total, side, pk: 0, tk: 0, start: Date.now(), acc: 0, paused: false };
  tmrSave(); rerenderCard(i); tmrBar(); tmrTick();
}
function tmrPause() {
  if (!TIMER) return;
  if (TIMER.paused) { TIMER.start = Date.now(); TIMER.paused = false; audioOn(); }
  else { TIMER.acc += (Date.now() - TIMER.start) / 1000; TIMER.paused = true; }
  tmrSave(); rerenderCard(TIMER.i); tmrBar(); tmrTick();
}
// Timer beenden; sec = einzutragende Zeit (null = Satz bleibt leer), full = Zeit ganz gehalten
function tmrEnd(sec, full = false) {
  if (!TIMER) return;
  const { i, j, f } = TIMER, it = draft.items[i];
  TIMER = null; clearTimeout(tmrTO);
  let ask = false;
  if (it && it.sets[j] && sec != null) {
    const st_ = it.sets[j];
    st_[f] = String(Math.max(1, Math.round(sec)));
    // 3.9.9.3: reine Zeitübung: ganz gehalten → Bewertung öffnet sich, vorzeitig gestoppt → zählt als „Limit“
    if ((it.ex.type === 'time' || it.ex.kt) && !st_.done) {
      if (!draft.edit && ssPair(i) >= 0) { tmrSave(); tmrBar(); ssTick(i, j, full ? '' : 'lim'); return; }
      if (full && !draft.edit) ask = true;
      else { st_.done = true; st_.f = 'lim'; if (!draft.edit) restStart(i, j); }
    }
  }
  tmrSave();
  if (it) rerenderCard(i);
  if (ask) rateOpen(i, j);
  tmrBar();
  if (it && sec != null && it.ex.type === 'tr') {
    const r = document.getElementById(`r-${i}-${j}`);
    if (r) { r.closest('.field').classList.add('focus'); r.focus({ preventScroll: true }); }
  }
}
function tmrStop() {
  if (!TIMER) return;
  const el = TIMER.total - tmrLeft(), ph = tmrPhase();
  // je Seite: eingetragen wird die Zeit der Seite, auf der gestoppt wurde (beim Wechsel die volle linke Seite)
  const v = ph ? (ph.k === 0 ? el : ph.k === 1 ? TIMER.side : el - TIMER.side - SIDE_SWITCH) : el;
  tmrEnd(v >= 1 ? v : null);
}
function tmrTick() {
  clearTimeout(tmrTO); if (!TIMER) return;
  const left = tmrLeft(), pc = Math.round((1 - left / TIMER.total) * 100) + '%';
  if (left <= 0) { tmrEnd(TIMER.side || TIMER.total, true); beep(); toast('Zeit um'); return; }
  const ph = tmrPhase(), show = ph ? ph.left : left;
  if (ph) {
    if (ph.k !== TIMER.pk) { if (ph.k === 1) tone(988, 587); else if (ph.k === 2) tone(587, 988); TIMER.pk = ph.k; tmrSave(); }
    const sec = Math.ceil(ph.left);
    if (ph.k === 1 && sec <= 3 && sec >= 1 && TIMER.tk !== sec) { TIMER.tk = sec; tone(1320, 1320, 0.06, 0.15); }
    const sd = document.getElementById(`tsd-${TIMER.i}-${TIMER.j}`); if (sd && sd.textContent !== ph.label) sd.textContent = ph.label;
    const bs = $('#tmr-sd'); if (bs && bs.textContent !== ph.label) bs.textContent = ph.label;
    const fl = document.getElementById(`tf-${TIMER.i}-${TIMER.j}`); if (fl) fl.classList.toggle('sw', ph.k === 1);
  }
  const inp = document.getElementById(`${TIMER.f}-${TIMER.i}-${TIMER.j}`); if (inp) inp.value = fmtClock(show);
  const fld = document.getElementById(`tf-${TIMER.i}-${TIMER.j}`); if (fld) fld.style.setProperty('--p', pc);
  const b = $('#tmr-t'); if (b && b.textContent !== fmtClock(show)) b.textContent = fmtClock(show);
  const pr = $('#tmr-p'); if (pr) pr.style.setProperty('--p', pc);
  if (!TIMER.paused) tmrTO = setTimeout(tmrTick, 200);
}
function timerBar() {
  if (!TIMER || !draft || !draft.items[TIMER.i]) return '<div id="tmrbar" hidden></div>';
  const it = draft.items[TIMER.i], left = tmrLeft(), pz = TIMER.paused, ph = tmrPhase();
  return `<div class="timerbar glass ${pz ? 'paused' : ''}" id="tmrbar" role="timer" aria-label="${esc(it.ex.name)}, Satz ${TIMER.j + 1}">
    <div class="tt"><span class="eyebrow">${pz ? 'Pausiert · ' : ''}${ph ? `<span id="tmr-sd">${ph.label}</span> · Satz ${TIMER.j + 1}/${it.sets.length}` : `${esc(it.ex.name)} · Satz ${TIMER.j + 1} von ${it.sets.length}`}</span><b id="tmr-t">${fmtClock(ph ? ph.left : left)}</b></div>
    ${pz ? `<button class="tb" data-act="tmr-x" aria-label="Timer verwerfen, der Satz bleibt leer">${ICON.x}</button>` : ''}
    <button class="tb" data-act="tmr-stop" aria-label="Stoppen und gelaufene Zeit eintragen">${ICON.stop}</button>
    <button class="tb main" data-act="tmr-pause" aria-label="${pz ? 'Fortsetzen' : 'Pausieren'}">${pz ? ICON.play : ICON.pause}</button>
    <i class="prog noglow" id="tmr-p" style="--p:${Math.round((1 - left / TIMER.total) * 100)}%"></i></div>`;
}
function tmrBar() { const el = $('#tmrbar'); if (el) el.outerHTML = timerBar(); }
function rerenderCard(i) {
  i = cardOf(i); const el = document.querySelector(`[data-card="${i}"]`);
  if (el) { const d = el.querySelector('details.how'); const open = d && d.open; el.outerHTML = cardHtml(i); if (open) document.querySelector(`[data-card="${i}"] details.how`).open = true; }
  updateTrainHead();
  if (FILL) fillMark();
  if (DDL) ddDraw();
}
function updateTrainHead() {
  const { done, tot } = workCount();
  const c = $('#tp-count'), b = $('#tp-bar'), bell = $('#tbell');
  if (c) c.textContent = trainCountText();
  if (b) b.style.width = (tot ? done / tot * 100 : 0) + '%';
  if (bell) bell.outerHTML = bellBtn('tbell');
}
function refreshTraining() {
  if (!draft || view !== 'training') return;
  const CARDS = '[data-card]:not([data-card="wu"])';
  if (document.querySelectorAll(CARDS).length !== draft.items.filter((t, i) => cardOf(i) === i).length) { if (!document.activeElement || !$('#app').contains(document.activeElement)) render(); return; }
  document.querySelectorAll(CARDS).forEach(el => {
    const i = +el.dataset.card, sw = pendingSwapFor(draft.items[i]);
    if ((el.dataset.swaphint || '') !== (sw ? sw.id : '') && !el.contains(document.activeElement) && !(TIMER && TIMER.i === i)) rerenderCard(i);
  });
  updateTrainHead();
}
function collectEntries() {
  const made = i => draft.items[i].sets.some(s => s.done || int(s.r) > 0);
  return draft.items.map((it, i) => {
    const x = it.ex, sa = ssPair(i);
    const sets = it.sets.filter(s => s.done || int(s.r) > 0).map(s => {
      const a = s.add && ADD_WHY[s.a] ? { a: s.a } : {};
      if (x.type === 'time') return { r: int(s.r), ...(s.done && SET_FEEL[s.f] ? { f: s.f } : {}), ...a };
      if (x.type === 'ca') return { r: int(s.r), v: num(s.v), u: num(s.u), ...(s.done && SET_FEEL[s.f] ? { f: s.f } : {}), ...a };
      if (x.type === 'tr') return { t: int(s.w) || it.tt, r: int(s.r), ...(s.done && SET_FEEL[s.f] ? { f: s.f } : {}), ...a };
      const w = Math.abs(num(s.w)) * (x.type === 'bw' && s.neg ? -1 : 1);
      const o = { w: x.type === 'kg' ? num(s.w) : w, r: int(s.r) };
      if (isPlated(x)) o.b = baseW(x);
      if (s.done && SET_FEEL[s.f]) o.f = s.f;
      return { ...o, ...a };
    }).filter(s => s.r > 0);
    // ab 3.0 stehen Notizen in der eigenen Tabelle; nur beim Bearbeiten alter Trainings bleibt die alte Notiz im Eintrag
    const en = { exId: x.id, name: x.name, type: etype(x), sets, note: draft.edit ? (it.note || '').trim() : '', feel: '' };
    if (it.rm && it.rm.length) en.rm = it.rm.slice();
    if (isTimed(x.type) || x.kt) en.tt = it.tt;
    if (x.type === 'kg' && gearOf(x)) en.g = gearOf(x);
    if (gripOf(x)) en.gr = gripOf(x);   // 3.12: Griff
    if (sa >= 0 && made(sa) && made(sa + 1)) en.ss = { w: draft.items[sa === i ? i + 1 : i - 1].ex.id, k: sa === i ? 'a' : 'b', ...(it.ssx ? { x: it.ssx } : {}) };   // 3.12: Supersatz mit
    if (usesEmpty(x)) en.e = 1;   // 3.9.3: Leergewicht gehört zum Gerät (auch Smith)
    if (it.swappedFrom && it.swappedFrom.id !== x.id) en.from = { id: it.swappedFrom.id, name: it.swappedFrom.name };
    return en;
  }).filter(en => en.sets.length || en.note);
}
function logoutSheet(off) {
  if (off && draft && navigator.onLine !== false && !pending.some(p => !seenIds.has(p.id))) return sheet(`<h2>Dein Training läuft noch</h2>
    <p class="help" style="margin:0">Meldest du dich jetzt ab, geht es verloren. Schließe es zuerst ab.</p>
    <a class="btn primary" href="#training" data-act="logout-no">Zum Training</a><button class="btn ghost danger" data-act="logout-yes">Trotzdem abmelden</button>`);
  sheet(`<div class="rowbetween"><span class="eyebrow">Konto</span><button type="button" class="iconbtn" data-act="logout-no" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button></div>
    <h2>${off ? 'Du bist offline' : 'Wirklich abmelden?'}</h2>
    <p class="help" style="margin:0">${off ? 'Dein letztes Training ist noch nicht in deinem Konto gespeichert. Meldest du dich jetzt ab, geht es verloren. Warte am besten, bis du wieder Netz hast.' : 'Du kannst dich jederzeit wieder anmelden. Deine Trainings und Chats bleiben in deinem Konto.'}</p>
    ${off ? `<button class="btn primary" data-act="logout-no">Abbrechen</button><button class="btn ghost danger" data-act="logout-yes">Trotzdem abmelden</button>` : `<button class="btn danger" data-act="logout-try">Abmelden</button><button class="btn ghost" data-act="logout-no">Abbrechen</button>`}`);
}
function sheet(inner) { $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><div class="sheet" role="dialog" aria-modal="true">${inner}</div></div>`; }
function finishSheet() {
  const entries = collectEntries();
  const sets = entries.reduce((a, en) => a + en.sets.length, 0);
  const vol = entries.filter(en => en.type === 'kg').reduce((a, en) => a + en.sets.reduce((b, s) => b + s.w * s.r, 0), 0);
  const caMin = entries.filter(en => en.type === 'ca').reduce((a, en) => a + sum(en.sets.map(z => int(z.r))), 0), caLeft = Math.max(0, CARDIO_GOAL - cardioWeek().n - caMin);   // 3.11
  const empty = draft.items.filter(it => !it.removed && !entries.some(en => en.exId === it.ex.id && (en.gr || '') === gripOf(it.ex))).map(it => exName(it.ex));
  const { plan, done } = plannedSets(), open = draft.items.filter(it => !(it.removed && !hasEntries(it))).map(it => ({ name: exName(it.ex), done: it.sets.filter(x => !setOpen(it, x)).length, n: it.sets.length })).filter(o => o.done < o.n);
  const abort = done < plan;
  sheet(`<h2>${abort ? 'Training beenden?' : 'Training abschließen?'}</h2>
    <dl class="kv"><dt>Sätze</dt><dd class="${abort ? 'warn' : ''}">${abort ? `${done} von ${plan}` : sets}</dd>${caMin && entries.every(en => en.type === 'ca') ? `<dt>Zeit</dt><dd>${caMin} Min.</dd>` : `<dt>Volumen</dt><dd>${fmtN(Math.round(toU(vol, unitAll())))} ${unitAll()}</dd>`}<dt>Dauer</dt><dd>${duration(draft.start, new Date().toISOString())}</dd>${caMin && aimOf() === 'aus' ? `<dt>Cardio</dt><dd>+${caMin} Min. · ${caLeft ? `noch ${caLeft} diese Woche` : 'Wochenziel erreicht'}</dd>` : ''}</dl>
    ${abort ? `<div class="abortbox"><span class="eyebrow">Noch ${plan - done} ${plan - done === 1 ? 'Satz' : 'Sätze'} offen</span><div class="openlist">${open.map(o => `<div><span>${esc(o.name)}</span><span>${o.done} von ${o.n}</span></div>`).join('')}</div></div>
      <div class="small muted">Wird als abgebrochen gespeichert. Für deine Flammen zählt es ganz normal. Offene Übungen rechnen beim nächsten Mal mit dem letzten vollständigen Training weiter.</div>` : (empty.length ? `<div class="small muted">Ohne Eintrag: ${esc(empty.join(', '))}</div>` : '')}
    ${sets ? '' : '<div class="err">Trage mindestens einen Satz ein.</div>'}
    <div class="btnrow">${abort ? `<button class="btn primary" data-act="fill-start">Werte eintragen</button><button class="btn ghost" data-act="finish-yes" ${sets ? '' : 'disabled'}>Jetzt beenden</button>` : `<button class="btn primary" data-act="finish-yes" ${sets ? '' : 'disabled'}>Speichern</button><button class="btn ghost" data-act="mclose">Weiter trainieren</button>`}</div>`);
}
function discardSheet() {
  sheet(`<h2>Training verwerfen?</h2><p class="muted" style="margin:0">Alle Einträge dieses Trainings gehen verloren. Deine Rotation bleibt unverändert.</p>
    <div class="btnrow"><button class="btn danger" data-act="discard-yes">Verwerfen</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`);
}
// Geplante Sätze dieses Trainings (mit + / − Satz angepasst). Weniger erledigte Sätze = abgebrochen.
// 3.9.8 (Manu): offen = Gewicht oder Wiederholungen fehlen (bei Körpergewicht/Zeit nur die Wiederholungen bzw. Zeit). Gestrichene Sätze zählen nie.
const setOpen = (it, x) => !(x.done || (int(x.r) > 0 && (it.ex.type !== 'kg' || num(x.w))));
function plannedSets() {
  let plan = 0, done = 0;
  draft.items.forEach(it => { if (it.removed && !hasEntries(it)) return; plan += it.sets.length; done += it.sets.filter(x => !setOpen(it, x)).length; });
  return { plan, done };
}
function finishTraining() {
  if (TIMER) tmrStop();
  const entries = collectEntries();
  if (!entries.some(en => en.sets.length)) return;
  const end = new Date().toISOString();
  const n = entries.reduce((a, en) => a + en.sets.length, 0);
  const swaps = draft.items.filter(it => it.swappedFrom).map(it => ({ fromId: it.swappedFrom.id, fromName: it.swappedFrom.name, toId: it.ex.id, toName: it.ex.name }));
  const summary = `${dlDraft()} ${draft.title}${draft.deload ? ' (Deload)' : ''} · ${n} Sätze · ` + entries.map(en => `${enName(en)}: ${fmtSets(en.type, en.sets)}${feelText(en) ? ` [${feelText(en)}]` : ''}${en.note ? ` (Notiz: ${en.note})` : ''}`).join(' | ');
  const { plan } = plannedSets();
  const k = draft.plan === 'mine' ? 'mine' : 'crew';
  endPauseToday();
  // 3.11.1: über Mitternacht zählt der Tag, an dem das Training begann (bis 8 Stunden)
  const sd = new Date(draft.start), late = dateKey(sd) !== todayStr() && Date.now() - sd < 8 * 36e5, ts = late ? new Date(new Date(sd).setHours(23, 59, 59, 0)).toISOString() : '';
  const e = addEvent('workout', { day: draft.day, plan: k, aim: aimOf(), warmup: draft.wu ? { dev: draft.wu.dev, done: !!draft.wu.done, min: str(draft.wu.min, 6), ...(draft.wu.dev === 'lauf' && num(draft.wu.inc) > 0 ? { inc: num(draft.wu.inc) } : {}) } : null, date: late ? dateKey(sd) : todayStr(), short: draft.short || dl(draft.day, null, k), ...(draft.extra && entries.every(en => en.type === 'ca') ? { extra: true } : {}), title: draft.title, start: draft.start, end, deload: !!draft.deload, deloadSkipped: !!draft.deloadSkipped, swaps, entries, pn: plan, out: draft.items.filter(it => !it.sets.length && it.rm && it.rm.length).map(it => ({ exId: it.ex.id, name: it.ex.name, rm: it.rm.slice() })) }, summary + (n < plan ? ` · abgebrochen (${n} von ${plan} Sätzen)` : ''), { ts });
  // Notizen aus dem Training: privat und (im Crew-Plan) für die Crew
  draft.items.forEach(it => {
    const base = { plan: k, exId: it.ex.id, day: draft.day, workoutId: e.id, ts: end };
    if ((it.note || '').trim()) addNote({ ...base, scope: 'private', body: it.note });
    if (k === 'crew' && (it.cnote || '').trim()) addNote({ ...base, scope: 'crew', body: it.cnote });
  });
  RATE = null; clearTimeout(restTO); draft = null; saveDraft(); $('#modal').innerHTML = ''; notesSync();
  const imp = improvements(e);
  // Cardio nach dem Krafttraining: keine zweite Flamme, zurück auf Start
  if (e.data.extra) { toast(`Cardio gespeichert · ${sum(entries.flatMap(en => en.sets.map(z => int(z.r))))} Min.`); location.hash = '#start'; return; }
  if (imp.length) toast(`${imp.length} ${imp.length === 1 ? 'Steigerung' : 'Steigerungen'} gespeichert`);
  location.hash = '#geschafft:' + e.id;
}
function applyToDraft(plan) {
  const old = draft.items, used = new Set(), res = [];
  plan.exercises.forEach(x => {
    const twin = plan.exercises.some(y => y !== x && y.id === x.id);   // 3.12: zweimal dieselbe Übung: nach Griff zuordnen
    let it = old.find(t => !used.has(t) && !t.swappedFrom && t.ex.id === x.id && (t.og == null || t.og === gripOf(x))) || (twin ? null : old.find(t => !used.has(t) && !t.swappedFrom && t.ex.id === x.id)) || old.find(t => !used.has(t) && t.swappedFrom && t.swappedFrom.id === x.id);
    if (it) {
      used.add(it);
      // 3.12: neuer Griff aus dem Plan nur, solange noch kein Satz steht; Gerät wie bisher im Training
      if (!it.swappedFrom) { const g0 = gripOf(it.ex), moved = (it.og != null && it.og !== gripOf(x)) || (!it.cut && !!it.ex.ss !== !!x.ss); if (moved && !it.sets.some(z => z.done)) { const note = { note: it.note, cnote: it.cnote, nscope: it.nscope }; Object.assign(it, newItem(clone(x), draft.deload), note); } else { it.ex = { ...clone(x), ...(it.ex.gear ? { gear: it.ex.gear } : {}) }; if (g0) { it.ex.grip = g0; delete it.ex.mg; } it.og = gripOf(x); } if (it.cut) delete it.ex.ss; }
      const target = draft.deload ? Math.ceil(x.sets / 2) : x.sets;
      while (it.sets.length < target) { const l = it.sets[it.sets.length - 1]; it.sets.push(blankSet(null, { w: l ? l.w : '', neg: l ? l.neg : false, alt: l ? l.alt || '' : '' })); }
      it.removed = false; res.push(it);
    } else res.push(newItem(clone(x), draft.deload));
  });
  old.forEach((t, i) => {
    if (used.has(t) || !hasEntries(t)) return;
    t.removed = true;
    let pos = 0;
    for (let j = i - 1; j >= 0; j--) { const k = res.indexOf(old[j]); if (k >= 0) { pos = k + 1; break; } }
    res.splice(pos, 0, t);
  });
  draft.items = res; draft.title = plan.title; ssDraft(); ssStageAll(); saveDraft();
}
// 3.9.3: Übung hinzufügen und Heute tauschen im Training: dasselbe Formular wie im Plan (Filter, Info, Aufwärmsatz, Gerät).
// Schalter „Nur heute | Fest im Plan“ (Standard nur heute). Im Crew-Plan zweiter Schalter „Für die Crew | Nur für mich“:
// beim Hinzufügen erst bei „Fest im Plan“, beim Tauschen immer (ersetzt „Für wen?“).
function swapForm(i, keep) { trainExForm('swap', i, keep); }
// 3.9.9.3: Halteübung am oberen Ende → Knopf zur nächsten Stufe, öffnet „Heute tauschen“ mit der Variante vorausgewählt
function varBtn(it, i) {
  const x = it.ex, up = it.vd === 'up', nx = x.type === 'time' && !draft.edit && !it.swappedFrom && it.vd ? (up ? VAR_NEXT : VAR_PREV)[x.id] : '', L = nx && libGet(nx);
  if (!L) return '';
  return `<span class="small muted">${up ? 'Nächste Stufe' : 'Leichtere Stufe'}: ${esc(L.name)}</span><div class="btnrow"><button class="btn small" data-act="var-next" data-i="${i}" data-id="${esc(L.id)}">Variante ansehen<span class="vstair${up ? '' : ' dn'}">${ICON.stairs}</span></button></div>`;
}
// 3.9.9.3: Stufe für die ganze Crew erst, wenn alle so weit sind (schwerer: alle an der Obergrenze, leichter: niemand schafft die Untergrenze).
// Wer die Übung noch nie gemacht hat, ist „noch nicht so weit“. Ohne Crew oder im eigenen Plan gibt es den Schalter gar nicht.
function ladderLock(fromId, toId) {
  const up = VAR_NEXT[fromId] === toId, down = VAR_PREV[fromId] === toId;
  if (!up && !down) return '';
  const L = libGet(fromId); if (!L) return '';
  const ppl = [cfg.me, ...crewMates()];
  const ok = p => { const h = normalSessions(p, fromId, 'time'), last = h[h.length - 1]; if (!last) return false;
    const ss = last.sets.filter(z => int(z.r) > 0), tt = int(last.tt) || Math.max(0, ...ss.map(z => int(z.r)));
    return up ? ss.length > 0 && tt >= L.max && ss.every(z => int(z.r) >= tt - 1) : ss.some(z => int(z.r) < L.min); };
  return ppl.every(ok) ? '' : up ? 'Für die Crew, sobald alle die Obergrenze erreicht haben.' : 'Für die Crew erst, wenn die Stufe allen zu schwer ist.';
}
function trainExForm(kind, i, keep) {
  const swap = kind === 'swap', it = swap ? draft.items[i] : null, x = it ? it.ex : null;
  if (!keep || !PK || PK.ctx !== kind) PK = { ctx: kind, ca: !!draft.extra, i, x: swap ? x : null, day: draft.day, sel: '', q: '', group: draft.extra ? 'Kondition' : swap ? 'Passend' : 'Alle', exclude: swap ? new Set([x.id, ...(it.swappedFrom ? [it.swappedFrom.id] : [])]) : fullIds(draft.items.map(y => y.ex)), day_: draft.items.filter((y, k) => !swap || k !== i).map(y => y.ex), vals: null };
  PK.reopen = () => trainExForm(kind, i, true);
  PK.onSel = L => trainFormRest(L, true);
  const title = swap ? 'Heute tauschen' : 'Übung hinzufügen';
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet full form tone-${DAY_TONE[draft.day]}" id="${swap ? 'swapform' : 'addform'}" data-i="${i ?? ''}" novalidate>
    ${sheetHead(swap ? `${esc(dlDraft())} · ${esc(x.name)}` : `Training · ${esc(dlDraft())}`, title)}
    <h2>${title}</h2>
    ${pickBlock(swap ? 'Ersatzübung suchen' : 'Übung aus der Bibliothek')}
    <div id="tf-rest"></div>
    <div class="err" id="sw-err" hidden></div>
    <div class="sbar"><button class="btn primary" type="submit">${swap ? 'Tauschen' : 'Hinzufügen'}</button></div>
  </form></div>`;
  renderPick();
  trainFormRest(libGet(PK.sel), false);
}
function trainFormRest(L, fill) {
  const box = $('#tf-rest'); if (!box || !PK) return;
  if (!L) { box.innerHTML = ''; return; }
  const swap = PK.ctx === 'swap', crew = draft.plan !== 'mine' && hasCrew(), tk = DAY_TONE[draft.day];
  if (fill) pkKeep();
  const pre = PK.pre || {}, lock = swap && crew && PK.x ? ladderLock(PK.x.id, L.id) : '';
  const def = exFromLib(L), when = pkVal('when', pre.when || 'today'), who = lock ? 'me' : pkVal('who', pre.who || 'crew');
  const sets = fill ? def.sets : pkVal('sets', def.sets), min = fill ? def.min : pkVal('min', def.min), max = fill ? def.max : pkVal('max', def.max);
  const gr0 = fill ? pickGrip(L, PK.day_, PK.q) : pkVal('grip', pickGrip(L, PK.day_, PK.q)), x0 = libX(L, '', gr0), g = L.type === 'kg' ? (fill ? myGear(x0) : pkVal('gear', myGear(x0))) : '';
  box.innerHTML = `<div class="pfinfo"><div class="rowbetween"><b>${esc(L.name)}</b><span class="tag" style="margin:0">${typeTag(L)}</span></div>
      <div id="pf-mus">${musPreview(musFor(L, gr0), tk)}</div>
      <span class="small ${L.cue ? 'muted' : 'warn-t'}">${L.cue ? esc(L.cue) : 'Noch keine Ausführungshinweise hinterlegt.'}</span>
      <button type="button" class="btn small ghost" data-act="lib-edit" data-id="${esc(L.id)}" style="align-self:flex-start">${L.owner === cfg.me ? 'Eigene Übung bearbeiten' : 'In der Bibliothek ansehen'}</button></div>
    ${draft.extra ? '<input type="hidden" name="who" value="me">' : swWhen(when)}
    ${!draft.extra && crew && (swap || when === 'plan') ? (lock ? swWho(who).replace('data-v="crew"', 'data-v="crew" disabled') + `<span class="small muted swlock">${ICON_LOCK14}${lock}</span>` : swWho(who)) : ''}
    <div class="grid3"><label>Sätze<input class="inp" id="sw-sets" name="sets" inputmode="numeric" value="${esc(sets)}"></label><label><span>${fromLab(L.type)}</span><input class="inp" id="sw-min" name="min" inputmode="numeric" value="${esc(min)}"></label><label>bis<input class="inp" id="sw-max" name="max" inputmode="numeric" value="${esc(max)}"></label></div>
    ${L.type === 'kg' ? warmSw(pkVal('warmup', '') === 'on', crew && when === 'plan' && who === 'crew') : ''}
    ${ggFields(L, g, gr0, { tk, crew, who: crew && who === 'crew' ? 'crew' : 'me', noWho: true })}`;
}
// 3.12: Supersatz = zwei Übungen direkt untereinander mit gleicher Kennung (ss). Passt das nicht mehr, sind es wieder einzelne Übungen.
function ssTidy(list) { list.forEach((x, i) => { if (x.ss && (list.filter(y => y.ss === x.ss).length !== 2 || ((list[i + 1] || {}).ss !== x.ss && (list[i - 1] || {}).ss !== x.ss))) x.ss_ = 1; }); list.forEach(x => { if (x.ss_) { delete x.ss; delete x.ss_; } }); return list; }
function ssDraft() { ssTidy(draft.items.map(it => it.ex)); }
const ssv = d => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON_LINK = ssv('<path d="M17 2.5 20.5 6 17 9.5"/><path d="M3.5 11V9.5A3.5 3.5 0 0 1 7 6h13.5"/><path d="M7 21.5 3.5 18 7 14.5"/><path d="M20.5 13v1.5A3.5 3.5 0 0 1 17 18H3.5"/>');
const ICON_ABX = ssv('<path d="M7 20V4"/><path d="M3.5 7.5 7 4l3.5 3.5"/><path d="M17 4v16"/><path d="m13.5 16.5 3.5 3.5 3.5-3.5"/>');
const ICON_CUT = ssv('<path d="M12 3v18" stroke-dasharray="3 3"/><path d="M8.5 12H2.5"/><path d="M5.5 9l-3 3 3 3"/><path d="M15.5 12h6"/><path d="m18.5 9 3 3-3 3"/>');
const ICON_GO = ssv('<path d="m9 5 7 7-7 7"/>');
// Fest im Plan: den Trainingstag im Plan ändern (wie Speichern im Plan-Tab)
function planDayEdit(day, fn, k = draft.plan === 'mine' ? 'mine' : 'crew') {
  const cur = planOf(cfg.me, k)[day]; if (!cur) return;
  const w = clone(cur); fn(w.exercises); ssTidy(w.exercises);
  const changes = diffPlan(cur, w, false); if (!changes.length) return;
  if (k === 'mine') addEvent('plan_change', { plan: 'mine', day, title: w.title, short: w.short, exercises: clone(w.exercises), changes, v2: true }, `Mein Plan: ${w.short} geändert`, { private: true });
  else addEvent('plan_change', { day, title: w.title, short: w.short, exercises: clone(w.exercises), changes, v2: true }, `${w.short} geändert: ${changes.map(diffText).join('; ')}`);
}
// Übung für den Plan: Griff einheitlich (leer = Standard)
const planX = x => { const y = clone(x), c = gripCanon(y, gripOf(y)); delete y.mg; if (c) y.grip = c; else delete y.grip; return y; };
function submitAdd(form) {
  const f = new FormData(form);
  const err = m => { const e = $('#sw-err'); e.textContent = m; e.hidden = false; };
  const L = libGet(PK && PK.sel);
  if (!L) return err('Bitte wähle eine Übung aus der Bibliothek oder erstelle eine neue.');
  const sets = int(f.get('sets')), min = int(f.get('min')), max = int(f.get('max'));
  if (!sets || sets > 10 || !min || !max || min > max) return err('Bitte prüfe Sätze und Spanne.');
  const gr = GRIPS[f.get('grip')] ? f.get('grip') : '';
  if (draft.items.some(y => y.ex.id === L.id && gripOf(y.ex) === gr)) return err(gr ? `${L.name} ist mit ${gripLabel(gr)} schon im Training.` : `${L.name} ist schon im Training.`);
  const fest = f.get('when') === 'plan', mineOnly = f.get('who') === 'me' && draft.plan !== 'mine' && hasCrew();
  const g = L.type === 'kg' && GEAR_KEYS.includes(f.get('gear')) ? f.get('gear') : '';
  const x = exFromLib(L, { sets, min, max, warmup: L.type === 'kg' && f.get('warmup') === 'on', ...(g ? { gear: g } : {}), ...(gr ? { grip: gr } : {}), ...(fest && mineOnly ? { personal: true } : {}) });
  if (g && g !== gearOf({ ...x, gear: '' }) && !gearPref(x)) addEvent('gear_pref', { exId: L.id, g, ...grKey(x) }, `${exName(x)}: ${gearLabel(g)}`);
  const ni = newItem(x, draft.deload, true); ni.extra = !fest;
  draft.items.push(ni); saveDraft();
  if (fest) planDayEdit(draft.day, ex => { if (!ex.some(y => y.id === x.id && gripOf(y) === gripOf(x))) ex.push(planX(x)); });
  PK = null; $('#modal').innerHTML = ''; render();
  setTimeout(() => { const c = document.querySelector(`[data-card="${draft.items.length - 1}"]`); if (c) c.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 60);
  toast(fest ? `${L.name} ist jetzt fest im Plan.` : `${L.name} heute extra.`);
}
// mode: 'carry' = eingetragene Werte zur neuen Übung mitnehmen und die alte ersetzen, 'both' = beide behalten
function doSwap(i, x, from, by, shared, mode) {
  if (TIMER) tmrStop();
  const it = draft.items[i];
  const ni = newItem(x, draft.deload, by === cfg.me); ni.swappedFrom = from; ni.swapBy = by;
  if (mode === 'carry') {
    const done = it.sets.map(z => convDSet(it.ex.type, x.type, z));
    ni.sets = done.concat(ni.sets.slice(done.length));
    ni.note = it.note || ''; ni.feel = it.feel || ''; ni.rm = (it.rm || []).slice();
  }
  if (hasEntries(it) && mode !== 'carry') draft.items.splice(i + 1, 0, ni); else draft.items.splice(i, 1, ni);
  saveDraft();
  if (shared) addEvent('swap', { day: draft.day, date: todayStr(), fromId: from.id, fromName: from.name, to: x }, `${dlDraft()}: ${from.name} heute durch ${x.name} ersetzt (für beide)`);
}
function submitSwap(form) {
  const f = new FormData(form), i = +form.dataset.i, it = draft.items[i];
  const err = m => { const e = $('#sw-err'); e.textContent = m; e.hidden = false; };
  const L = libGet(PK && PK.sel);
  const sets = int(f.get('sets')), min = int(f.get('min')), max = int(f.get('max'));
  if (!L) return err('Bitte wähle die Ersatzübung aus der Bibliothek oder erstelle eine neue.');
  if (!sets || sets > 10 || !min || !max || min > max) return err('Bitte prüfe Sätze und Spanne.');
  const from = it.swappedFrom || { id: it.ex.id, name: it.ex.name };
  if (L.id === it.ex.id || L.id === from.id) return err('Das ist dieselbe Übung.');
  const g = L.type === 'kg' && GEAR_KEYS.includes(f.get('gear')) ? f.get('gear') : '';
  const fest = f.get('when') === 'plan', mineOnly = f.get('who') === 'me', gr = GRIPS[f.get('grip')] ? f.get('grip') : '';
  const x = exFromLib(L, { sets, min, max, warmup: L.type === 'kg' && f.get('warmup') === 'on', ...(g ? { gear: g } : {}), ...(gr ? { grip: gr } : {}), ...(fest && mineOnly && draft.plan !== 'mine' ? { personal: true } : {}) }), shared = !fest && !mineOnly && draft.plan !== 'mine' && crewMates().length > 0;
  if (fest) planDayEdit(draft.day, ex => { const k0 = ex.findIndex(y => y.id === from.id && gripOf(y) === it.og), k = k0 >= 0 ? k0 : ex.findIndex(y => y.id === from.id || y.id === it.ex.id); if (k >= 0) ex.splice(k, 1, { ...planX(x), replaces: ex[k].id }); });
  if (hasEntries(it)) { swapAsk(i, x, from, shared); return; }
  PK = null; $('#modal').innerHTML = '';
  doSwap(i, x, from, cfg.me, shared);
  render();
  toast(shared ? 'Getauscht. Deine Crew sieht den Tausch.' : 'Getauscht');
}
// Bei der alten Übung stehen schon Werte: mitnehmen oder beide behalten?
let SWAPQ = null;
function swapAsk(i, x, from, shared) {
  const it = draft.items[i], tn = DAY_TONE[draft.day];
  SWAPQ = { i, x, from, shared };
  const sets = it.sets.filter(z => z.done || int(z.r) > 0).map(z => `<span class="mono">${it.ex.type === 'kg' && num(z.w) ? fmtU(num(z.w), unitOf(it.ex)) + ' × ' : it.ex.type === 'bw' && num(z.w) ? (z.neg ? '−' : '+') + fmtN(num(z.w)) + ' kg × ' : ''}${it.ex.type === 'time' ? int(z.r) + ' s' : int(z.r) || '–'}</span>`);
  const same = it.ex.type === x.type;
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><div class="sheet swapask t-${tn}" role="dialog" aria-modal="true" aria-label="Werte mitnehmen?">
    <span class="eyebrow">${esc(it.ex.name)} → ${esc(x.name)}</span>
    <h2>Werte mitnehmen?</h2>
    <p class="muted" style="margin:0">${sets.length ? `Bei ${esc(it.ex.name)} ${sets.length === 1 ? 'steht schon 1 Satz' : `stehen schon ${sets.length} Sätze`}: ${sets.join(', ')}.` : `Bei ${esc(it.ex.name)} steht schon eine Notiz.`}</p>
    <button class="btn swq main" data-act="sw-carry"><b>Werte zu ${esc(x.name)} mitnehmen</b><span>${esc(it.ex.name)} fällt aus dem Training. Für dich ist ${esc(x.name)} heute die Übung.</span></button>
    <button class="btn swq" data-act="sw-both"><b>Beide behalten</b><span>Du hast die Sätze wirklich bei ${esc(it.ex.name)} gemacht. ${esc(x.name)} kommt darunter.</span></button>
    <span class="small muted">${same ? 'Gewicht und Wiederholungen werden übernommen.' : 'Andere Übungsart: Das Gewicht wird nicht übernommen, nur die Wiederholungen.'}</span>
    <button class="lnk" data-act="sw-back" style="align-self:center">Zurück zur Auswahl</button>
  </div></div>`;
}
function swapDo(mode) {
  const q = SWAPQ; if (!q || !draft) return;
  SWAPQ = null; PK = null; $('#modal').innerHTML = '';
  doSwap(q.i, q.x, q.from, cfg.me, q.shared, mode);
  render();
  toast((mode === 'carry' ? 'Getauscht, Werte übernommen.' : 'Getauscht, beide bleiben.') + (q.shared ? ' Deine Crew sieht den Tausch.' : ''));
}

/* ---------- Übungsauswahl: überall dieselbe (Plan, Heute tauschen, Training bearbeiten, Zusammenführen) ---------- */
let PK = null;   // { ctx, x, day, sel, q, group, exclude, type, onSel, reopen, vals }
const libAll = () => Object.values(st().lib).filter(L => !L.del && !L.into);
const libVisible = () => libAll().filter(L => !L.hidden);
const libGet = id => { const lib = st().lib; const L = lib[libTarget(lib, id)]; return L && !L.del ? L : null; };
const libGroups = withMatch => [...(withMatch ? ['Passend'] : []), 'Alle', 'Kondition', ...Object.keys(BODY.groups)];
const inGroupL = (L, g) => g === 'Alle' || (g === 'Kondition' ? L.kond : !!BODY.groups[g] && L.p.some(k => BODY.groups[g].includes(k)));
const searchNorm = v => String(v || '').toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();
// 3.11.1: weitere Suchwörter, nur für die Suche (stehen nicht in „Suchbegriffe“)
const LIB_ALT = { crunches: 'situps sit ups bauchpresse', liegestuetze: 'pushups push ups diamant eng', 'knie-liegestuetze': 'pushups push ups', laufband: 'laufen joggen gehen treadmill', 'fahrrad-ergometer': 'radfahren', schulterdruecken: 'schulterpresse shoulder press', 'military-press': 'schulterpresse', brustpresse: 'chest press', beinpresse: 'leg press', beinstrecker: 'leg extension', beinbeuger: 'leg curl', seitheben: 'lateral raise', klimmzuege: 'pullups chinups chin ups eng untergriff', bankdruecken: 'enges bankdrücken close grip bench press', latzug: 'breit eng', 'trizeps-seil': 'seil stange pushdown', maschinenrudern: 'rudern an der maschine', kreuzheben: 'deadlifts', plank: 'unterarmstütz' };
const fold = v => v.replace(/[äöü]/g, c => ({ ä: 'a', ö: 'o', ü: 'u' }[c])).replace(/ß/g, 'ss');
const libText = L => searchNorm(L.name) + ' ' + L.id.replace(/-/g, ' ') + ' ' + searchNorm(L.syn) + ' ' + (LIB_ALT[L.id] || '') + ' ' + fold(searchNorm(L.name));
// höchstens ein Tippfehler (Buchstabe fehlt, zu viel, falsch oder zwei vertauscht), verglichen mit dem Wortanfang
function near1(t, w) {
  if (t.length < 5) return false;
  for (const n of [t.length - 1, t.length, t.length + 1]) {
    const v = w.slice(0, n); if (v.length < n) continue;
    let i = 0; while (i < t.length && i < v.length && t[i] === v[i]) i++;
    const a = t.slice(i), b = v.slice(i);
    if (a.slice(1) === b || a === b.slice(1) || a.slice(1) === b.slice(1) || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2))) return true;
  }
  return false;
}
function libSearch(q, group, x, o = {}) {
  const toks = searchNorm(q).split(' ').filter(Boolean);
  const pool = (o.hidden ? libAll() : libVisible()).filter(L => !(o.exclude && o.exclude.has(L.id)) && (!o.type || L.type === o.type));
  let list = pool.filter(L => toks.every(t => libText(L).includes(t)));
  if (!list.length && toks.length) list = pool.filter(L => { const ws = libText(L).split(' '); return toks.every(t => libText(L).includes(t) || ws.some(w => near1(t, w) || near1(fold(t), w))); });
  if (group === 'Passend' && x && o.ctx === 'ss') return antagList(list, x);   // 3.12: Gegenspieler für den Supersatz
  if (group === 'Passend' && x) {
    const P = new Set(musOf(x).p);
    return list.map(L => ({ L, sc: L.p.filter(k => P.has(k)).length })).filter(v => v.sc > 0 && v.L.id !== x.id).sort((a, b) => b.sc - a.sc || a.L.name.localeCompare(b.L.name, 'de')).map(v => v.L);
  }
  const byOwn = (a, b) => (b.owner === cfg.me) - (a.owner === cfg.me) || a.name.localeCompare(b.name, 'de');
  if (group === 'Ausgeblendet') return libAll().filter(L => L.hidden && toks.every(t => libText(L).includes(t))).sort(byOwn);
  if (group === 'Eigene') return list.filter(L => L.owner === cfg.me).sort(byOwn);
  return list.filter(L => inGroupL(L, group)).sort(byOwn);
}
function libItem(L, tk, act, sel) {
  const m = { p: L.p, s: L.s };
  const own = L.owner === cfg.me;
  return `<button type="button" role="option" class="sugitem ${sel ? 'sel' : ''} ${own ? 'own' : ''}" data-act="${act}" data-id="${esc(L.id)}" aria-selected="${!!sel}">${bodyFig(bestView(m), tk, m, { w: 22, nums: false })}<span class="sgt"><b>${own ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-label="Eigene Übung"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>` : ''}${esc(L.name)}</b><span>${esc(m.p.map(k => BODY.names[k][0]).join(', ') || (L.type === 'ca' ? 'Ausdauer' : 'Noch keine Muskeln'))}</span></span><span class="${!sel && PK && PK.day_ && PK.day_.some(y => y.id === L.id) ? 'ip' : 'tp'}">${sel ? 'Ändern' : PK && PK.day_ && PK.day_.some(y => y.id === L.id) ? 'Im Plan' : TYPE_LABEL[L.type]}</span></button>`;
}
const pickBlock = label => `<label>${label}<span class="swsearch">${ICON.search}<input class="inp" id="pk-q" value="${esc(PK.q || '')}" maxlength="60" autocomplete="off" placeholder="z. B. Beinpresse, Burpees"></span></label><div id="pk-sug" class="sug"></div>`;
function renderPick() {
  const box = $('#pk-sug'); if (!box || !PK) return;
  const tk = DAY_TONE[PK.day] || 'y';
  if (PK.sel) { const L = libGet(PK.sel); if (L) { box.innerHTML = `<div class="suglist">${libItem(L, tk, 'pk-clear', true)}</div>`; return; } PK.sel = ''; }
  const groups = PK.ca ? ['Kondition'] : libGroups(!!PK.x);   // 3.11.2: nach dem Krafttraining nur Cardio
  if (!groups.includes(PK.group)) PK.group = groups[0];
  const q = PK.q || '';
  let hits = libSearch(q, PK.group, PK.x, PK), label = PK.group === 'Passend' && PK.ctx === 'ss' ? `Gegenspieler zu ${PK.x.name || (libGet(PK.x.id) || {}).name}` : PK.group === 'Passend' ? `Gleiche Hauptmuskeln wie ${PK.x.name}` : PK.group === 'Alle' ? 'Alle Übungen' : PK.group === 'Kondition' ? 'Ganzkörper / Kondition' : PK.group;
  if (q.trim() && !hits.length && PK.group !== 'Alle') { hits = libSearch(q, 'Alle', PK.x, PK); label = 'Treffer in der Bibliothek'; }
  if (PK.ca) { hits = hits.filter(L => L.type === 'ca'); label = 'Cardio'; }
  const chips = PK.ca ? '' : `<div class="chips scroll" role="group" aria-label="Nach Muskelgruppe filtern">${groups.map(g => `<button type="button" class="pchip ${g === PK.group ? 'tonep' : ''}" data-act="pk-g" data-v="${g}" aria-pressed="${g === PK.group}">${g === 'Passend' && PK.ctx === 'ss' ? 'Gegenspieler' : g}</button>`).join('')}</div>`;
  box.innerHTML = chips + `<div class="eyebrow" style="margin:4px 2px 0">${esc(label)} · ${hits.length}</div>
    <div class="suglist" role="listbox" aria-label="${esc(label)}">${hits.slice(0, 40).map(L => libItem(L, tk, 'pk-pick')).join('')}
    ${PK.ctx === 'merge' || PK.ca ? '' : `<button type="button" class="sugitem new" data-act="pk-new"><span class="plus">+</span><span class="sgt"><b>${q.trim() ? `„${esc(q.trim())}“ als neue Übung erstellen` : 'Neue Übung erstellen'}</b><span>${hits.length ? 'Nicht dabei? Name, Art und Muskeln festlegen' : 'Nichts gefunden. Name, Art und Muskeln festlegen'}</span></span></button>`}</div>`;
  const on = box.querySelector('.chips.scroll .pchip[aria-pressed="true"]'); if (on) on.parentElement.scrollLeft = Math.max(0, on.offsetLeft - 16);
}
// Werte des offenen Formulars merken, bevor eine neue Übung erstellt wird
function pkKeep() { const f = $('#modal form'); if (!f || !PK) return; PK.vals = {}; new FormData(f).forEach((v, k) => { PK.vals[k] = v; }); f.querySelectorAll('input[type=checkbox]').forEach(c => { PK.vals[c.name] = c.checked ? 'on' : ''; }); }
const pkVal = (k, d) => (PK && PK.vals && PK.vals[k] != null ? PK.vals[k] : d);
// Übung aus der Bibliothek für Plan oder Training: Sätze und Spanne aus dem eigenen Plan, sonst Standard der Bibliothek
function exFromLib(L, extra = {}) {
  const def = PEOPLE.flatMap(p => [planOf(p, 'mine'), planOf(p)].flatMap(pl => PD(pl).flatMap(d => pl[d].exercises))).find(y => y.id === L.id);
  return cleanEx({ id: L.id, name: L.name, type: L.type, sets: def ? def.sets : L.sets, min: def ? def.min : L.min, max: def ? def.max : L.max, step: isTimed(L.type) ? 0 : def ? def.step : 2.5, warmup: false, muscles: musFor(L, extra.grip), cue: L.cue, video: L.video, ...(L.tpl ? { tpl: L.tpl } : {}), ...extra });
}
// Übung ist irgendwo in Gebrauch (Verlauf, Pläne): dann nur ausblenden statt löschen und die Art bleibt fest
const libUsed = id => PEOPLE.some(p => (st().hist[p][id] || []).length || [planOf(p, 'mine'), planOf(p)].some(pl => PD(pl).some(d => pl[d].exercises.some(x => x.id === id))));
const libHasHist = id => PEOPLE.some(p => (st().hist[p][id] || []).length);

/* ---------- Bibliothek (ab 3.0) ----------
   Der Grundbestand ist fest und für niemanden änderbar. Eigene Übungen liegen in der Tabelle „library“ mit owner = ich,
   sichtbar für mich und meine Crew. Offline zuerst: Änderungen stehen sofort in libSheet und gehen über LIBQ an die Datenbank. */
const libOwn = id => { const L = libGet(id); return !!(L && L.owner && L.owner === cfg.me); };
let LIBQ = (() => { const v = LS.get('lib.q', []); return Array.isArray(v) ? v : []; })();
function libDbData(L) {
  // „name“ zusätzlich klein: die Prüfung in der Datenbank (Sperrliste, doppelte Namen) liest dieses Feld
  return { 'ID': L.id, 'Name': L.name, name: L.name, 'Art': TYPE_LABEL[L.type], 'Gruppe': L.kond ? 'Kondition' : '', 'Hauptmuskeln': L.p.map(k => BODY.names[k][0]).join('; '), 'Nebenmuskeln': L.s.map(k => BODY.names[k][0]).join('; '),
    'Sätze': L.sets, 'Spanne von': L.min, 'Spanne bis': L.max, 'Ausführung': L.cue || '', 'Video': L.video || '', 'Suchbegriffe': L.syn || '', 'Ausgeblendet': !!L.hidden, 'Zusammengeführt in': L.into || '', 'Geändert am': new Date().toISOString(), 'Geändert von': pname(cfg.me) };
}
function libApplyRow(row) {
  libSheet = (Array.isArray(libSheet) ? libSheet : []).filter(r => r.id !== row.id);
  if (!row.deleted) libSheet.push(libDbRow(row));
  LS.set('lib.sheet', libSheet); invalidate();
}
function libSaveOwn(rec) {
  const L = cleanLib(rec);
  const row = { id: L.id, owner: cfg.me, crew_id: hasCrew() ? CREW.id : null, data: libDbData(L), deleted: !!L.del };
  LIBQ = LIBQ.filter(q => q.id !== L.id).concat([row]); LS.set('lib.q', LIBQ);
  libApplyRow(row); libPush();
  return L.id;
}
let libPushing = null;
function libPush() {
  if (libPushing || !LIBQ.length || cfg.key !== 'supabase' || navigator.onLine === false) return libPushing || Promise.resolve();
  libPushing = (async () => {
    try {
      for (const row of LIBQ.slice()) {
        const r = await sb.from('library').upsert(row, { onConflict: 'id' });
        if (r.error) { const c = sbErr(r.error); if (c.code === 'network') return; toast(/Bibliothek/.test(c.msg || '') ? 'Diese Übung gibt es schon in der Bibliothek.' : /anderen Namen/.test(c.msg || '') ? 'Bitte wähle einen anderen Namen.' : 'Übung nicht gespeichert'); }
        LIBQ = LIBQ.filter(q => q !== row); LS.set('lib.q', LIBQ);
      }
    } finally { libPushing = null; }
  })();
  return libPushing;
}
// Eigene Übung als Vorschlag für den Grundbestand: landet als Feedback beim Betreiber
async function libSuggest(id) {
  const L = libGet(id); if (!L) return;
  const text = `Vorschlag für die Bibliothek: ${L.name} (${TYPE_LABEL[L.type]}, ${L.sets} × ${L.min}–${L.max})\nHaupt: ${L.p.map(k => BODY.names[k][0]).join(', ') || '–'}\nNeben: ${L.s.map(k => BODY.names[k][0]).join(', ') || '–'}\nAusführung: ${L.cue || '–'}${L.video ? '\nVideo: ' + L.video : ''}\nKennung: ${L.id}`;
  const r = await sb.from('feedback').insert({ kind: 'uebung', text: text.slice(0, 4000), app_version: APP_VERSION, platform: /iPhone|iPad/.test(navigator.userAgent) ? 'iOS' : 'Web' });
  toast(r.error ? 'Vorschlag nicht gesendet. Bitte später noch einmal.' : 'Danke! Dein Vorschlag ist angekommen.');
}
// Übung aus dem Grundbestand (oder eine Crew-Übung) ansehen, mit „Als Vorlage nutzen“
function libView(L, opts = {}) {
  const tk = opts.tk || 'y', timed = isTimed(L.type);
  LF = { id: L.id, tk, opts, view: true };
  const gr0 = opts.grip || pickGrip(L), g0 = L.type === 'kg' ? myGear(libX(L, '', gr0)) : '';
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><div class="sheet full form tone-${tk}" role="dialog" aria-modal="true">
    ${sheetHead(L.owner ? 'Übung deiner Crew' : 'Bibliothek', esc(L.name))}
    <h2>${esc(L.name)}</h2>
    <div class="ro"><span class="eyebrow">Art</span><div class="rotag"><span class="tag kgtag" style="margin:0">${typeTag(L)}</span><span class="tag" style="margin:0">Standard ${L.sets} × ${L.min}–${L.max}${timed ? ' s' : ''}</span>${L.kond ? '<span class="tag" style="margin:0">Kondition</span>' : ''}</div></div>
    ${ggFields(L, g0, gr0, { tk })}
    <div class="musform"><span class="eyebrow">Muskeln</span><div id="pf-mus">${musPreview(musFor(L, gr0), tk)}</div></div>
    ${L.cue ? `<div class="ro"><span class="eyebrow">Ausführung</span><p style="margin:0">${esc(L.cue)}</p></div>` : ''}
    <div class="ro"><span class="eyebrow">Video</span><a class="vlink" href="${esc(videoUrl(L))}" target="_blank" rel="noopener">▶ ${L.video ? 'Video ansehen' : 'Shorts auf YouTube'}</a></div>
    <div class="sbar"><button class="btn primary" type="button" data-act="lib-tpl" data-id="${esc(L.id)}">${ICON.copy || ''}Als Vorlage nutzen</button></div>
  </div></div>`;
}
const libSig = L => JSON.stringify([L.type, L.p.slice().sort(), L.s.slice().sort(), !!L.kond, +L.sets, +L.min, +L.max, (L.cue || '').trim(), (L.video || '').trim(), (L.syn || '').trim()]);
// Formularwerte als Übung (für den Vergleich mit der Vorlage)
function lfRead(form) {
  const f = new FormData(form);
  let m; try { m = cleanMuscles(JSON.parse(f.get('muscles') || 'null')) || { p: [], s: [] }; } catch (e) { m = { p: [], s: [] }; }
  return { name: String(f.get('name') || '').trim(), type: TYPE_LABEL[f.get('type')] ? f.get('type') : (LF && LF.lockType) || 'kg', p: m.p, s: m.s, kond: f.get('kond') === 'on', sets: int(f.get('sets')), min: int(f.get('min')), max: int(f.get('max')), cue: String(f.get('cue') || '').trim(), video: String(f.get('video') || '').trim(), syn: String(f.get('syn') || '').trim() };
}
// Mit Vorlage: speichern erst, wenn sich mehr als der Name geändert hat
function lfCheck() {
  const form = $('#libform'); if (!form || !LF || !LF.tpl) return;
  const same = libSig(cleanLib({ ...lfRead(form), id: 'x' })) === LF.tpl;
  const b = form.querySelector('.sbar .btn.primary'), w = form.querySelector('.sbar .why');
  if (b) { b.disabled = same; b.style.opacity = same ? '.4' : ''; }
  if (w) w.hidden = !same;
}

/* ---------- Eigene Übung erstellen oder bearbeiten ---------- */
let LF = null;   // { id, tk, opts, tpl }
function libForm(L, opts = {}) {
  if (L && L.owner !== cfg.me) { libView(L, opts); return; }   // Grundbestand und Crew-Übungen: nur ansehen
  const tpl = opts.tpl ? libGet(opts.tpl) : null;
  const isNew = !L;
  const x = L || (tpl ? cleanLib({ ...tpl, id: 'neu', owner: null, hidden: false, into: '' }) : cleanLib({ id: 'neu', name: opts.name || '', type: opts.type || 'kg' }));
  if (isNew && !tpl) x.name = (opts.name || '').trim();
  const tk = opts.tk || (builder && DAY_TONE[builder.day]) || (L && DAY_TONE[exerciseDay(L.id)]) || 'y';
  const lockType = !isNew && libHasHist(x.id);
  LF = { id: isNew ? '' : x.id, tk, opts, tpl: tpl ? libSig(tpl) : null, tplId: tpl ? (tpl.tpl || tpl.id) : '', lockType: lockType ? x.type : null };
  const used = !isNew && libUsed(x.id);
  const merged = isNew ? [] : Object.values(st().lib).filter(y => y.into === x.id && !y.del && y.owner === cfg.me);
  const timed = isTimed(x.type);
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet full form tone-${tk}" id="libform" novalidate>
    ${sheetHead('Eigene Übung', isNew ? 'Neue eigene Übung' : esc(x.name))}
    <h2>${isNew ? 'Eigene Übung' : esc(x.name)}</h2>
    ${tpl ? `<p class="tplchip">${ICON.copy.replace(/18/g, '14')}Vorlage: ${esc(tpl.name)}</p>` : ''}
    <label>Name<input class="inp" id="lf-name" name="name" value="${esc(x.name)}" maxlength="80" required autocomplete="off"></label>
    <div id="lf-sim"></div>
    <fieldset class="radios"><legend>Art</legend><div class="typeseg" role="group" aria-label="Art der Übung">${LIB_TYPES.map(k => [k, TYPE_LABEL[k]]).map(([k, v]) => `<label class="tsb"><input type="radio" name="type" value="${k}" ${x.type === k ? 'checked' : ''} ${lockType && x.type !== k ? 'disabled' : ''}><span>${v}</span></label>`).join('')}</div>
      ${lockType ? '<span class="help">Die Art bleibt fest, weil es schon Trainings mit dieser Übung gibt. Für eine andere Art lege eine neue Übung an.</span>' : '<span class="help">Gewicht: kg und Wdh. · Körpergewicht: Wdh., optional ± kg · Zeit: Sekunden · Zeit + Wdh.: Wdh. in fester Zeit · Cardio: Minuten am Gerät.</span>'}</fieldset>
    <label class="chk"><input type="checkbox" name="kond" ${x.kond ? 'checked' : ''}><span>Gruppe Kondition<small>Erscheint zusätzlich unter „Kondition“ (z. B. Burpees).</small></span></label>
    <div class="musform"><span class="eyebrow">Muskeln</span>
      <div id="f-mus-prev">${musPreview({ p: x.p, s: x.s }, tk)}</div>
      <input type="hidden" id="f-muscles" name="muscles" value="${esc(JSON.stringify({ p: x.p, s: x.s }))}">
      <button type="button" class="btn small" data-act="mus-edit">Muskeln bearbeiten</button></div>
    <div class="grid3"><label>Sätze<input class="inp" name="sets" inputmode="numeric" value="${x.sets}"></label>
      <label><span id="lf-unit">${fromLab(x.type)}</span><input class="inp" name="min" inputmode="numeric" value="${x.min}"></label>
      <label>bis<input class="inp" name="max" inputmode="numeric" value="${x.max}"></label></div>
    <span class="help" style="margin-top:-6px">Standard beim Hinzufügen zum Plan.</span>
    <label>Ausführung<textarea name="cue" rows="4" maxlength="1500" placeholder="Worauf es ankommt, z. B. Rücken gerade, langsam absenken">${esc(x.cue)}</textarea></label>
    <label>Video-Link (optional)<input class="inp" name="video" type="url" inputmode="url" value="${esc(x.video)}" placeholder="https://youtube.com/shorts/…"><span class="help">Leer: Die App sucht passende YouTube Shorts.</span></label>
    <label>Suchbegriffe (optional)<input class="inp" name="syn" value="${esc(x.syn)}" maxlength="200" placeholder="z. B. Captain's Chair, Pull-ups"><span class="help">Weitere Namen, unter denen die Suche die Übung findet.</span></label>
    <div class="vis">${ICON_CREW14.replace(/14/g, '18')}<span><b>${hasCrew() ? 'Sichtbar für dich und deine Crew.' : 'Nur für dich sichtbar.'}</b>${hasCrew() ? '' : ' Sobald du in einer Crew bist, kann deine Crew sie auch nutzen.'}</span></div>
    <div class="err" id="lf-err" hidden></div>
    ${isNew ? '' : `<div class="libmore">
      ${merged.length ? `<div class="eyebrow">Zusammengeführt</div>${merged.map(y => `<div class="devrow"><span class="small" style="flex:1">${esc(y.name)}</span><button type="button" class="btn small ghost" data-act="lib-unmerge" data-id="${esc(y.id)}">Trennen</button></div>`).join('')}` : ''}
      <div class="btnrow wrap">
        <button type="button" class="btn small" data-act="lib-suggest" data-id="${esc(x.id)}">Für die Bibliothek vorschlagen</button>
        <button type="button" class="btn small ghost" data-act="lib-merge">Mit anderer Übung zusammenführen</button>
        ${x.hidden ? '<button type="button" class="btn small ghost" data-act="lib-show">Wieder einblenden</button>' : used ? '<button type="button" class="btn small ghost" data-act="lib-hide">Ausblenden</button>' : '<button type="button" class="btn small ghost danger-t" data-act="lib-del">Löschen</button>'}
      </div>
      ${used && !x.hidden ? '<span class="help">Wird in Plänen oder im Verlauf genutzt. Ausblenden versteckt sie in der Auswahl, der Verlauf bleibt.</span>' : ''}
    </div>`}
    <div class="sbar"><span class="why" ${tpl ? '' : 'hidden'}>Ändere mehr als den Namen.</span><button class="btn primary" type="submit">${isNew ? 'Speichern' : 'Speichern'}</button></div>
  </form></div>`;
  libSim(); lfCheck();
  if (isNew) setTimeout(() => { const n = $('#lf-name'); if (n && !n.value) n.focus(); }, 50);
}
// Ähnliche Namen beim Erstellen anzeigen (gegen doppelte Übungen)
function libSim() {
  const box = $('#lf-sim'), n = $('#lf-name'); if (!box || !n) return;
  const q = normName(n.value), toks = q.split(' ').filter(t => t.length > 3);
  if (!toks.length) { box.innerHTML = ''; return; }
  const sim = libVisible().filter(L => L.id !== LF.id).map(L => ({ L, sc: toks.filter(t => libText(L).includes(t)).length + (normName(L.name) === q ? 5 : 0) })).filter(v => v.sc >= Math.min(2, toks.length) || toks.some(t => t.length >= 6 && libText(v.L).includes(t))).sort((a, b) => b.sc - a.sc).slice(0, 4).map(v => v.L);
  box.innerHTML = sim.length ? `<div class="simbox"><span class="eyebrow">Gibt es vielleicht schon</span>${sim.map(L => `<button type="button" class="pchip" data-act="lf-use" data-id="${esc(L.id)}">${esc(L.name)}</button>`).join('')}</div>` : '';
}
function submitLib(form) {
  const err = m => { const e = $('#lf-err'); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: 'center' }); };
  const v = lfRead(form);
  if (!v.name) return err('Bitte gib einen Namen ein.');
  if (!v.sets || v.sets > 10) return err('Sätze: bitte eine Zahl von 1 bis 10.');
  if (!v.min || !v.max || v.min > v.max) return err('Bitte gib eine gültige Spanne an, z. B. 8 bis 12.');
  if (LF.tpl && libSig(cleanLib({ ...v, id: 'x' })) === LF.tpl) return err('Ändere mehr als den Namen. Sonst nimm einfach die Übung aus der Bibliothek.');
  const same = s => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
  const base = Object.values(st().lib).find(L => !L.owner && !L.del && same(L.name) === same(v.name));
  if (base && base.id !== LF.id) return err(`„${base.name}“ gibt es schon in der Bibliothek. Wähle einen anderen Namen oder nutze sie als Vorlage.`);
  const dup = libVisible().find(L => L.id !== LF.id && same(L.name) === same(v.name));
  if (dup) return err(`„${dup.name}“ gibt es schon. Bitte wähle einen anderen Namen.`);
  const old = LF.id ? st().lib[LF.id] : null;
  const type = old && libHasHist(old.id) ? old.type : v.type;
  const id = LF.id || ((slug(v.name).slice(0, 40) || 'uebung') + '-' + uid().slice(0, 6));
  const rec = { ...(old || {}), ...v, id, type, hidden: old ? old.hidden : false, del: false, into: old ? old.into : '', owner: cfg.me, tpl: old ? old.tpl || '' : LF.tplId || '' };
  if (old && libSig(cleanLib(rec)) === libSig(old) && old.name === v.name) { libFormDone(id); return; }
  libSaveOwn(rec);
  toast(old ? 'Übung gespeichert' : 'Eigene Übung erstellt');
  libFormDone(id);
}
function libFormDone(id) {
  const o = LF && LF.opts; LF = null;
  if (o && o.done) o.done(id); else { $('#modal').innerHTML = ''; render(); }
}
function libAct(kind) {
  const L = LF && st().lib[LF.id]; if (!L || L.owner !== cfg.me) return;
  if (kind === 'hide') { libSaveOwn({ ...L, hidden: true }); toast('Ausgeblendet. Unter „Ausgeblendet“ wieder einblenden.'); }
  if (kind === 'show') { libSaveOwn({ ...L, hidden: false }); toast('Wieder eingeblendet'); }
  if (kind === 'del') { if (libUsed(L.id)) return; libSaveOwn({ ...L, del: true }); toast('Übung gelöscht'); }
  libFormDone(kind === 'del' ? '' : L.id);
}
// Zusammenführen: Verlauf, Pläne und Notizen der einen Übung zählen danach für die andere
function libMergeForm(id) {
  const L = st().lib[id]; if (!L) return;
  const back = LF; 
  PK = { ctx: 'merge', x: { id: L.id, name: L.name, muscles: { p: L.p, s: L.s } }, day: back ? Object.keys(DAY_TONE).find(d => DAY_TONE[d] === back.tk) : 'A', sel: '', q: '', group: 'Passend', exclude: new Set([id]), type: L.type, src: id, back };
  PK.onSel = () => mergePreview();
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet full form" id="mergeform" novalidate>
    ${sheetHead('Bibliothek · ' + esc(L.name), 'Zusammenführen')}
    <h2>Zusammenführen</h2>
    <p class="help" style="margin:0"><b>${esc(L.name)}</b> geht in der gewählten Übung auf. Trainings, Pläne und Notizen beider Personen zählen danach dort. Lässt sich in der Bibliothek wieder trennen. Nur Übungen derselben Art (${TYPE_LABEL[L.type]}).</p>
    ${pickBlock('Übung, die bleibt')}
    <div id="mg-prev"></div>
    <div class="err" id="mg-err" hidden></div>
    <div class="sbar"><button class="btn primary" type="submit">Zusammenführen</button></div>
  </form></div>`;
  renderPick(); mergePreview();
}
function mergePreview() {
  const box = $('#mg-prev'); if (!box || !PK) return;
  const L = st().lib[PK.src], T = PK.sel && libGet(PK.sel);
  if (!T) { box.innerHTML = ''; return; }
  const n = p => (st().hist[p][L.id] || []).length;
  const plans = PEOPLE.flatMap(p => pdays(p).filter(d => planOf(p)[d].exercises.some(x => x.id === L.id)).map(d => `${p === cfg.me ? 'dein' : gen(pname(p))} ${dl(d, p)}`));
  const notes = PEOPLE.reduce((a, p) => a + (st().hist[p][L.id] || []).filter(h => h.note).length, 0);
  box.innerHTML = `<div class="abortbox"><span class="eyebrow">Wandert zu ${esc(T.name)}</span><div class="openlist">${PEOPLE.map(p => `<div><span>Trainings ${esc(p === cfg.me ? 'von dir' : 'von ' + p)}</span><span>${n(p)}</span></div>`).join('')}<div><span>Pläne</span><span>${esc(plans.join(', ') || 'keine')}</span></div><div><span>Notizen</span><span>${notes}</span></div></div></div>`;
}
function submitMerge() {
  const err = m => { const e = $('#mg-err'); e.textContent = m; e.hidden = false; };
  const L = st().lib[PK.src], T = PK.sel && libGet(PK.sel);
  if (!T) return err('Bitte wähle die Übung, die bleiben soll.');
  if (T.type !== L.type) return err('Nur Übungen derselben Art lassen sich zusammenführen.');
  if (L.owner !== cfg.me) return err('Nur eigene Übungen lassen sich zusammenführen.');
  libSaveOwn({ ...L, into: T.id });
  builder = null; PK = null; LF = null; $('#modal').innerHTML = '';
  toast(`${L.name} ist jetzt Teil von ${T.name}`); render();
}

/* ---------- Bibliothek im Plan-Tab ---------- */
// Fokus in der Notizen-Ansicht endet beim ersten eigenen Scrollen oder Tippen
document.addEventListener('pointerdown', () => { if (NOTE_FOCUS && NOTE_FOCUS.dim && view === 'notizen' && Date.now() - NOTE_FOCUS.t > 300) noteFocusEnd(); }, true);
document.addEventListener('scroll', () => { if (NOTE_FOCUS && view === 'notizen' && Date.now() - NOTE_FOCUS.t > 500) noteFocusEnd(); }, true);
const LIBV = { q: '', group: 'Alle' };
function libListHTML() {
  const anyHidden = libAll().some(L => L.hidden && L.owner === cfg.me);
  const groups = ['Alle', 'Eigene', 'Kondition', ...Object.keys(BODY.groups), ...(anyHidden ? ['Ausgeblendet'] : [])];
  if (!groups.includes(LIBV.group)) LIBV.group = 'Alle';
  const hits = libSearch(LIBV.q, LIBV.group, null, {});
  const own = hits.filter(L => L.owner === cfg.me).length;
  return `<div class="chips scroll" role="group" aria-label="Filter">${groups.map(g => `<button type="button" class="pchip ${g === LIBV.group ? 'tonep' : ''}" data-act="lib-g" data-v="${g}" aria-pressed="${g === LIBV.group}">${g}</button>`).join('')}</div>
    <div class="eyebrow" style="margin:4px 2px 0">${hits.length} ${hits.length === 1 ? 'Übung' : 'Übungen'}${own ? ` · ${own} ${own === 1 ? 'eigene' : 'eigene'}` : ''}</div>
    <div class="suglist">${hits.map(L => libItem(L, 'y', 'lib-open')).join('') || `<div class="empty">${LIBV.group === 'Eigene' ? 'Noch keine eigenen Übungen.' : 'Keine Übung gefunden.'}</div>`}</div>`;
}
function viewLibrary() {
  return `<h1 class="display" style="font-size:30px">Bibliothek</h1>
    <label class="libsearch"><span class="swsearch">${ICON.search}<input class="inp" id="lib-q" value="${esc(LIBV.q)}" autocomplete="off" placeholder="Übung suchen" aria-label="Übung suchen"></span></label>
    <div class="newitem"><button type="button" class="sugitem new" data-act="lib-new"><span class="plus">+</span><span class="sgt"><b>Eigene Übung erstellen</b><span>Leer starten oder eine Übung als Vorlage nehmen</span></span></button></div>
    <div id="lib-list">${libListHTML()}</div>`;
}

/* ---------- Verlauf ---------- */
function viewVerlauf() {
  const seg = `<div class="seg" role="group" aria-label="Ansicht">${[['aktiv', 'Aktivität'], ['uebungen', 'Übungen'], ['kalender', 'Kalender']].map(([k, v]) => `<button data-act="vtab" data-v="${k}" aria-pressed="${verlaufTab === k}">${v}</button>`).join('')}</div>`;
  const s = st(), me = cfg.me, other = partner();
  if (verlaufTab === 'aktiv') return seg + `<section class="card" style="padding:4px 16px">${s.feed.length ? `<div class="feed">${s.feed.map(feedItem).join('')}</div>` : '<div class="empty">Noch keine Einträge. Starte dein erstes Training auf der Startseite.</div>'}</section>`;
  if (verlaufTab === 'kalender') return seg + viewCalendar();
  const inPlan = new Set();
  const row = x => {
    inPlan.add(x.id);
    const a = lastAny(me, x.id, `~${gripOf(x)}~`), b = lastAny(other, x.id, `~${gripOf(x)}~`);
    return `<a class="exrow" href="#uebung:${encodeURIComponent(x.id)}"><div class="n"><b>${esc(x.name)}</b><span class="small muted">${TYPE_LABEL[x.type]}${x.personal ? ' · nur ich' : ''}</span></div>
      <div class="vals"><span>${a ? metricLabel(a.type, a.sets) : '–'}</span><span class="r">${b ? metricLabel(b.type, b.sets) : '–'}</span></div><span class="chev">›</span></a>`;
  };
  const vk = curPlan(), vp = planOf(me, vk);
  const days = PD(vp).map(d => `<div class="sec-title"><h2 style="display:flex;gap:8px;align-items:center">${dayChip(d, me, '', vk)} ${esc(vp[d].title)}</h2></div><section class="card" style="padding:4px 16px">${vp[d].exercises.map(row).join('') || '<div class="empty">Keine Übungen</div>'}</section>`).join('');
  const archived = Object.keys(s.exInfo).filter(id => !inPlan.has(id) && (s.hist[me][id] || s.hist[other][id]));
  const legend = `<div class="legend"><span>oben: du</span><span>unten: ${nm(other)}</span><span>· letzte Einheit</span></div>`;
  return seg + legend + days + (archived.length ? `<div class="sec-title"><h2>Archiv</h2></div><div class="small muted" style="margin:0 2px">Ausgetauschte, entfernte oder spontan getauschte Übungen. Ihr Verlauf bleibt erhalten.</div><section class="card" style="padding:4px 16px">${archived.map(id => row({ id, ...s.exInfo[id] })).join('')}</section>` : '');
}
/* Kürzel im Kalender: erster Buchstabe; bei gleichem Buchstaben zwei; bei gleichem Namen Buchstabe + Zahl.
   Wer im Profil selbst ein Kürzel festgelegt hat, behält es. */
function kurzMap() {
  const out = {}, nameOf = p => String(pname(p) || '?').trim() || '?';
  const one = p => nameOf(p).charAt(0).toUpperCase(), two = p => one(p) + (nameOf(p).charAt(1) || '').toLowerCase();
  PEOPLE.forEach(p => { const k = (PROFILES[p] || {}).kurz; if (k) out[p] = k; });
  const taken = new Set(Object.values(out).map(k => k.toUpperCase()));
  const auto = PEOPLE.filter(p => !out[p]), g1 = {};
  auto.forEach(p => (g1[one(p)] = g1[one(p)] || []).push(p));
  Object.entries(g1).forEach(([c, g]) => {
    if (g.length === 1 && !taken.has(c)) { out[g[0]] = c; return; }
    const g2 = {}; g.forEach(p => (g2[two(p)] = g2[two(p)] || []).push(p));
    Object.entries(g2).forEach(([c2, gg]) => { if (gg.length === 1 && c2.length === 2 && !taken.has(c2.toUpperCase())) out[gg[0]] = c2; else gg.forEach((p, i) => { out[p] = c + (i + 1); }); });
  });
  return out;
}
function viewCalendar() {
  const s = st(), first = new Date(cal.y, cal.m, 1), offset = (first.getDay() + 6) % 7, daysIn = new Date(cal.y, cal.m + 1, 0).getDate();
  const map = {}; const add = (k, o) => (map[k] = map[k] || []).push(o);
  s.workouts.forEach(w => add(dateKey(w.ts), { p: w.person, day: w.data.day, kind: w.data.deload ? 'deload' : w.abort ? 'abort' : 'workout', e: w }));
  s.extras.forEach(w => add(dateKey(w.ts), { p: w.person, day: w.data.day, kind: 'extra', e: w }));   // nur in der Liste, keine zweite Marke
  // Pausen (eigene immer, andere nur geteilte) als schwarze Marke mit Kürzel
  const mFrom = `${cal.y}-${pad2(cal.m + 1)}-01`, mTo = `${cal.y}-${pad2(cal.m + 1)}-${pad2(daysIn)}`;
  PEOPLE.forEach(p => pausesOf(p).forEach(x => { for (let k = x.from < mFrom ? mFrom : x.from; k <= x.to && k <= mTo; k = addDays(k, 1)) add(k, { p, kind: 'pause', z: x }); }));
  const K = kurzMap();
  const today = todayStr();
  let cells = '';
  for (let i = 0; i < offset; i++) cells += '<div class="cd empty"></div>';
  for (let d = 1; d <= daysIn; d++) {
    const k = `${cal.y}-${pad2(cal.m + 1)}-${pad2(d)}`;
    const items = (map[k] || []).sort((a, b) => PEOPLE.indexOf(a.p) - PEOPLE.indexOf(b.p));
    cells += `<button class="cd ${k === today ? 'today' : ''} ${k === cal.sel ? 'sel' : ''}" data-act="calday" data-v="${k}" aria-label="${d}. ${items.length ? items.length + ' Einträge' : 'kein Eintrag'}"><span class="dn">${d}</span><span class="marks">${items.filter(o => o.kind !== 'extra').map(o => o.kind === 'pause' ? `<i class="cm pz" title="${nm(o.p)} · Pause">${esc(K[o.p] || '?')}</i>` : `<i class="cm t-${DAY_TONE[o.day]} ${o.kind === 'deload' ? 'dl' : o.kind}" title="${nm(o.p)} · ${esc(dl(o.day, o.p))}">${esc(K[o.p] || '?')}</i>`).join('')}</span></button>`;
  }
  const sel = (map[cal.sel] || []).filter(o => o.e).map(o => o.e).sort((a, b) => b.ts.localeCompare(a.ts));
  const selPz = (map[cal.sel] || []).filter(o => o.kind === 'pause').map(o => {
    const own = o.p === cfg.me, r = own ? pzReason(o.z) : null, n = dayNum(o.z.to) - dayNum(o.z.from) + 1;
    return `<div class="fi"><span class="pz-ic" style="width:34px;height:34px">${ICON[r ? r.icon : 'hourglass']}</span><div><div class="t"><span><b>${own ? 'Du' : nm(o.p)}</b> ${own ? 'machst' : 'macht'} Pause${r ? ' · ' + r.label : ''}</span></div><div class="m">${o.z.from === o.z.to ? pzDate(o.z.from) : `${pzDate(o.z.from)} – ${pzDate(o.z.to)} · ${n} Tage`}</div></div></div>`;
  }).join('');
  const myK = K[cfg.me] || 'M';
  const title = first.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  return `<section class="card cal">
      <div class="calnav"><button class="iconbtn" data-act="calmove" data-v="-1" aria-label="Voriger Monat">${ICON.left}</button><b>${title}</b><button class="iconbtn" data-act="calmove" data-v="1" aria-label="Nächster Monat">${ICON.right}</button></div>
      <div class="calgrid">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(w => `<span class="wd">${w}</span>`).join('')}${cells}</div>
      <div class="legend">${DAYS.filter(d => s.workouts.some(w => w.data.day === d)).map(d => `<span class="ln"><i class="cm t-${DAY_TONE[d]}">${esc(myK)}</i>${esc(dl(d))}</span>`).join('')}</div>
      <div class="legend"><span class="ln"><i class="cm t-n abort">${esc(myK)}</i>abgebrochen</span><span class="ln"><i class="cm t-n dl">${esc(myK)}</i>Deload</span><span class="ln"><i class="cm pz">${ICON.hourglass}</i>Pause</span></div>
    </section>
    <div class="sec-title"><h2>${new Date(cal.sel + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</h2></div>
    <section class="card" style="padding:4px 16px">${sel.length || selPz ? `<div class="feed">${selPz}${sel.map(feedItem).join('')}</div>` : '<div class="empty">An diesem Tag hat niemand trainiert.</div>'}</section>`;
}
function chartSvg(series, label) {
  const pts = series.flatMap(sr => sr.points);
  if (!pts.length) return '<div class="empty">Noch keine Daten.</div>';
  const W = 340, H = 170, L = 38, R = 14, T = 16, B = 26;
  const t0 = Math.min(...pts.map(p => p.t)), t1 = Math.max(...pts.map(p => p.t));
  let v0 = Math.min(...pts.map(p => p.v)), v1 = Math.max(...pts.map(p => p.v));
  if (v0 === v1) { v0 -= 2; v1 += 2; }
  const raw = (v1 - v0) / 3, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const stepV = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw) || 10 * mag;
  v0 = Math.floor(v0 / stepV) * stepV; if (pts.every(p => p.v >= 0)) v0 = Math.max(0, v0);
  v1 = Math.ceil(v1 / stepV) * stepV; if (v1 === v0) v1 = v0 + stepV;
  const ticks = Math.round((v1 - v0) / stepV);
  const X = t => t1 === t0 ? (L + W - R) / 2 : L + (t - t0) / (t1 - t0) * (W - L - R);
  const Y = v => T + (1 - (v - v0) / (v1 - v0)) * (H - T - B);
  let g = '';
  for (let k = 0; k <= ticks; k++) {
    const v = v0 + stepV * k;
    g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(255,255,255,.14)" stroke-width="1"/><text x="${L - 6}" y="${Y(v) + 3}" text-anchor="end">${fmtN(v)}</text>`;
  }
  const dlb = t => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  g += `<text x="${L}" y="${H - 6}">${dlb(t0)}</text>${t1 !== t0 ? `<text x="${W - R}" y="${H - 6}" text-anchor="end">${dlb(t1)}</text>` : ''}`;
  series.forEach(sr => {
    if (!sr.points.length) return;
    g += `<polyline fill="none" stroke="${sr.color}" stroke-width="2.5" ${sr.dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" stroke-linecap="round" points="${sr.points.map(p => `${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ')}"/>`;
    sr.points.forEach((p, i) => { if (p.lab && (i === 0 || sr.points[i - 1].lab !== p.lab)) g += `<text class="plab" x="${X(p.t).toFixed(1)}" y="${(Y(p.v) - 9).toFixed(1)}" text-anchor="middle">${esc(p.lab)}</text>`; });
    sr.points.forEach((p, i) => { const last = i === sr.points.length - 1; g += `<circle cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="${last ? 4.5 : 3}" fill="${last ? sr.color : '#000'}" stroke="${sr.color}" stroke-width="2"/>`; });
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf ${esc(label)}">${g}</svg>`;
}
const LEG = (dash) => `<svg width="18" height="4" aria-hidden="true"><line x1="0" y1="2" x2="18" y2="2" stroke="#fff" stroke-width="3" ${dash ? 'stroke-dasharray="4 3"' : ''}/></svg>`;
/* ---------- Fortschritt: fairer Vergleich unabhängig von Körpergewicht und Kraftniveau ----------
   Pro Übung der Wert jeder Einheit (geschätzte Maximalkraft, Sekunden oder Wdh. pro Minute) im Verhältnis zum
   Durchschnitt der ersten zwei Einheiten im Zeitraum. Körpergewichtsübungen mit festem Bezugsgewicht. */
const PERIODS = { '4w': ['4 Wochen', 28], '3m': ['3 Monate', 91], all: ['Seit Start', 0] };
let exMode = 'fort', exPeriod = '4w';
function progress(p, id, per, type, g) {
  const all = normalSessions(p, id, null, g).filter(h => h.sets.some(x => int(x.r) > 0));
  if (!all.length) return null;
  const ty = type || all[all.length - 1].type;
  const days = PERIODS[per || exPeriod][1], from = days ? Date.now() - days * 864e5 : 0;
  const hs = all.filter(h => h.type === ty && +new Date(h.ts) >= from);
  if (hs.length < 3) return { n: hs.length, pts: [], pct: null };
  const ref = ty === 'bw' ? bwRef(p, hs[0].ts) : 0;
  const vals = hs.map(h => sessionStrength(h, null, p, ref));
  const base = (vals[0] + vals[1]) / 2;
  if (!(base > 0)) return { n: hs.length, pts: [], pct: null };
  const pts = hs.map((h, i) => ({ t: +new Date(h.ts), v: Math.round((vals[i] / base - 1) * 1000) / 10 }));
  return { n: hs.length, pts, pct: pts[pts.length - 1].v };
}
const fmtPct = v => (v == null ? '–' : `${v > 0.5 ? '+' : v < -0.5 ? '−' : '±'}${fmtN(Math.abs(Math.round(v)))} %`);
const zusLabel = h => { const ss = h.sets.filter(x => int(x.r) > 0); if (!ss.length) return ''; const b = ss.reduce((a, x) => (int(x.r) > int(a.r) ? x : a)); const w = num(b.w); return w ? (w > 0 ? '+' : '−') + fmtN(Math.abs(w)) : ''; };
// 3.9.3: Startseite: Fortschritt der Crew über die gemeinsamen Übungen, Filter Gesamt und je Trainingstag (Chips mit Punkt in
// Tagesfarbe), Graph mit Legende, darunter die gewählten Personen (Standard du). Nur Crew, keine Freunde.
let stDay = 'all', stSel = new Set();
function crewProgress(p, ids) {
  // Je Übung der Fortschritt (an meinem Gerät der Person); Verlauf = Mittel der jeweils letzten Werte je Übung über die Zeit
  const per = ids.map(x => progress(p, x.id, '4w', x.type, [x.type === 'kg' ? myGear(x, p) : '', gripOf(x), ''].join('~'))).filter(r => r && r.pct != null);
  if (!per.length) return { pct: null, n: 0, pts: [] };
  const evs = per.flatMap((r, k) => r.pts.map(pt => ({ k, ...pt }))).sort((a, b) => a.t - b.t), last = {};
  // Ein Punkt je Trainingstag (alle Übungen dieses Tages zusammen), sonst entstehen Treppen
  const byDay = new Map();
  evs.forEach(e => { last[e.k] = e.v; const vs = Object.values(last); byDay.set(dateKey(new Date(e.t).toISOString()), { t: e.t, v: Math.round(vs.reduce((a, b) => a + b, 0) / vs.length * 10) / 10 }); });
  const pts = [...byDay.values()];
  return { pct: avg(per.map(r => r.pct)), n: per.length, pts };
}
/* ---------- 3.9.7: Analysekern und Hub „Dein Körper“ (nur für dich selbst, rechnet auf dem Gerät) ----------
   Sätze pro Muskelgruppe und Woche aus den letzten 14 Tagen: Hauptmuskel zählt 1, Hilfsmuskel 0,5.
   Unter 6 Sätzen pro Woche fehlt oft der Wachstumsreiz, mehr bringt bis etwa 10+ zusätzlich, aber abnehmend
   (Schoenfeld, Ogborn & Krieger 2017; Baz-Valle et al. 2022; Pelland et al. 2024).
   Kleine Muskeln höchstens 4, große höchstens 8 harte Sätze pro Training, der Rest gehört auf einen anderen Tag
   (abnehmender Nutzen pro Einheit, Remmert et al. 2023). */
const HUB_GR = { 'Obere Brust': ['brust_o'], 'Untere Brust': ['brust_u', 'serratus'], 'Vordere Schulter': ['schulter_v'], 'Seitliche Schulter': ['schulter_s'], 'Hintere Schulter': ['schulter_h', 'rotatoren'], 'Nacken': ['nacken'], 'Oberer Rücken': ['trapez_mu', 'rhomboiden', 'teres'], 'Latissimus': ['latissimus'], 'Unterer Rücken': ['ruecken_u'], 'Bizeps': ['bizeps', 'brachialis'], 'Unterarme': ['brachiorad', 'ua_beuger', 'ua_strecker'], 'Trizeps': ['trizeps_l', 'trizeps_s'], 'Gerader Bauch': ['bauch'], 'Schräge Bauchmuskeln': ['bauch_s'], 'Hüftbeuger': ['hueftbeuger'], 'Gesäß': ['gluteus'], 'Seitliches Gesäß': ['gluteus_m'], 'Quadrizeps': ['quad_rf', 'quad_vl', 'quad_vm'], 'Adduktoren': ['adduktoren'], 'Beinbeuger': ['hams_a', 'hams_i'], 'Waden': ['waden', 'soleus'], 'Schienbein': ['schienbein'] };
const HUB_OF = {}; Object.entries(HUB_GR).forEach(([g, ks]) => ks.forEach(k => { HUB_OF[k] = g; }));
const HUB_SMALL = new Set(['Seitliche Schulter', 'Hintere Schulter', 'Nacken', 'Bizeps', 'Unterarme', 'Trizeps', 'Waden', 'Schienbein', 'Hüftbeuger', 'Seitliches Gesäß', 'Adduktoren', 'Schräge Bauchmuskeln']);
// 3.10: Sätze je Ziel (AIM_SETS). Muskelaufbau: Minimum 6, Ziel 10/8, Maximum 11 je Training für alle Muskeln (Remmert, Pelland et al. 2025).
const hubSet = () => AIM_SETS[aimOf()] || AIM_SETS.muskel;
const hubMin = () => hubSet().min, hubGoal = g => hubSet().goal[HUB_SMALL.has(g) ? 1 : 0], hubCap = g => hubSet().cap[HUB_SMALL.has(g) ? 1 : 0];
const HUB_C = { c: TONE_HEX.c, y: TONE_HEX.y, m: TONE_HEX.m, g: MUS_BASE };
const HUB_LBL = { c: 'Läuft', y: 'Auffällig', m: 'Handeln', g: 'Nicht trainiert', n: 'Zu wenig Daten' };
const AKKU_C = ['#ff4d3d', '#fff200', '#3fd16b'];
let hubLg = null;   // 3.9.8: Legende antippen → erst alle Muskeln der Farbe, dann einzeln der Reihe nach
function hubBlink(gs) {
  const set = new Set(gs);
  document.querySelectorAll('#hub .hubfig [data-m]').forEach(el => { el.classList.remove('blink'); if (set.has(HUB_OF[el.dataset.m])) { void el.getBoundingClientRect(); el.classList.add('blink'); } });
}
// 3.11.4: Vorne und hinten stehen nebeneinander, deshalb blinken alle Muskeln der Farbe gleichzeitig (Manu 27.12.)
function hubLegend(k) {
  const { G } = hubData(), gs = Object.keys(G).filter(g => G[g].st === k);
  if (!gs.length) return;
  let pick, cap;
  if (!hubLg || hubLg.k !== k) {
    pick = gs; hubLg = { k, i: -1 };
    cap = `${HUB_LBL[k]}: ${gs.length} ${gs.length === 1 ? 'Muskel' : 'Muskeln'}${gs.length > 1 ? ' · weiter tippen für einzeln' : ''}`;
  } else {
    hubLg.i = (hubLg.i + 1) % gs.length; const g = gs[hubLg.i];
    pick = [g]; cap = `${g} · ${hubLg.i + 1} von ${gs.length} · Muskel antippen für Details`;
  }
  hubLg.cap = cap;
  const h = $('#hub');
  if (h) { h.querySelectorAll('.lgb').forEach(b => b.classList.toggle('on', b.dataset.k === k)); const c = $('#hubcap'); if (c) c.textContent = cap; }
  hubBlink(pick);
}
const hubSince = days => Date.now() - days * 864e5;
const hubDone = en => (en.type === 'ca' ? [] : en.sets.filter(s => int(s.r) > 0));   // 3.11: Cardio zählt nicht als Satz je Muskel
function hubData() {
  const S = st(); if (S.__hub) return S.__hub;
  // 3.10: nur Trainings mit dem aktuellen Ziel; nach einem Zielwechsel läuft der Wochenschnitt über die Tage seit dem Wechsel
  const p = cfg.me, aim = aimOf(p), ai = aimInfo(p), since = ai && ai.prev && ai.since ? new Date(ai.since) : null;
  const all = S.workouts.filter(w => w.person === p && (w.data.aim || 'muskel') === aim), d14 = hubSince(14), d56 = hubSince(56);
  const winD = since && since > d14 ? Math.max(1, (Date.now() - since) / 864e5) : 14;
  const recent = all.filter(w => new Date(w.ts) >= d14), base = all.filter(w => new Date(w.ts) < d14 && new Date(w.ts) >= d56);
  const G = {}; Object.keys(HUB_GR).forEach(g => { G[g] = { vol: 0, pSets: 0, ex: {}, pain: 0 }; });
  const roleOf = (m, g) => (m.p.some(k => HUB_OF[k] === g) ? 1 : m.s.some(k => HUB_OF[k] === g) ? 0.5 : 0);
  recent.forEach(w => w.data.entries.forEach(en => {
    const m = musOf(musX(en)), n = hubDone(en).length, ek = en.exId + '~' + (en.gr || '');   // 3.12: je Griff eigene Zeile und eigene Muskeln
    if (!n) return;
    Object.keys(HUB_GR).forEach(g => {
      const r = roleOf(m, g); if (!r) return;
      const o = G[g]; o.vol += n * r; if (r === 1) o.pSets += n;
      const e = o.ex[ek] = o.ex[ek] || { id: en.exId, gr: en.gr || '', name: enName(en), type: en.type, role: r, n: 0, days: new Set() };
      e.n += n; e.days.add(w.data.day);
      if (r === 1 && (en.rm || []).includes('schmerz')) o.pain++;
    });
  }));
  Object.entries(G).forEach(([g, o]) => {
    o.week = Math.round(o.vol / winD * 7 * 2) / 2;
    o.plat = []; let enough = false;
    Object.values(o.ex).forEach(e => {
      const hs = (S.hist[p][e.id] || []).filter(h => (h.gr || '') === e.gr), last = hs[hs.length - 1], ns = normalSessions(p, e.id, e.type, hk(last)).filter(h => h.aim === aim);
      if (ns.length >= 2) enough = true;
      if (e.role === 1 && !isTimed(e.type) && isPlateau(ns, null, p)) o.plat.push(e);
    });
    // Grau: unter 2 Sätzen pro Woche, auch wenn ein Muskel nur nebenbei mitarbeitet
    o.st = o.week < 2 ? 'g' : !enough ? 'n' : (o.plat.length || o.pain) ? 'm' : o.week < hubMin() ? 'y' : 'c';
    // Sammelt Daten nach Zielwechsel: bis 7 Tage, 2 Trainings und 4 Sätze mit dem neuen Ziel
    if (since && o.st !== 'g' && (Date.now() - since < 7 * 864e5 || recent.filter(w => w.data.entries.some(en => o.ex[en.exId + '~' + (en.gr || '')])).length < 2 || o.vol < 4)) o.st = 'n';
  });
  S.__hub = { G, recent, base, akku: hubAkku(p, recent, base), since };
  trainerRate(S.__hub);
  if (aim === 'aus') hubCardio(S.__hub);
  return S.__hub;
}
/* ---------- 3.10: Dein Trainer (Dein Körper + Plan-Check, Designs ST-33 bis ST-40, freigegeben 24.12.2026) ----------
   Jeder Muskel hat zwei Werte: Gemacht (echte Sätze der letzten 14 Tage pro Woche) und Plan (Sätze pro Woche, wenn jeder Plantag
   einmal trainiert wird). Etiketten: PLAN = der Plan liefert weniger als das Wochenziel, mehr als das Maximum je Training oder
   mehr als 150 % des Ziels → Planvorschlag. HINWEIS = Plan passt, ein Training fehlte. RAT = Stillstand oder Schmerzen (Pink),
   dazu „Erholung“, wenn der Akku nicht „Erholt“ zeigt. Vorschläge mit mehr Sätzen warten dann. BUILT ändert nie selbst etwas.
   Mehr Sätze bringen bis etwa 10 pro Woche mehr Zuwachs, danach flacht es ab (Schoenfeld 2017, Pelland 2024); Isolationssätze
   zuerst kürzen oder verschieben, Grundübungen nie (sie tragen mehrere Muskeln). */
function trainerPlan(g) {
  const P = hubPlan(g); let plan = 0, maxD = 0, maxDay = '';
  P.D.forEach(o => { const v = o.ex.reduce((a, e) => a + e.r * int(e.x.sets), 0); plan += v; if (v > maxD) { maxD = v; maxDay = o.d; } });
  return { P, plan, maxD, maxDay, has: P.D.some(o => o.ex.some(e => e.r === 1)) };
}
// Kürzen: über dem Maximum je Training zuerst Isolationssätze an einen anderen Tag verschieben, über 150 % Isolation entfernen oder −1 (min. 2)
// 3.11.1: Kürzen und Verschieben darf keinen anderen Muskel unter sein Wochenziel oder über sein Maximum je Training bringen.
// Vorher widersprachen sich die Muskeln (Hüftbeuger: „Beinheben auch an B&T“, Bauch: „Beinheben raus“) und das hörte nie auf.
function trainerGuard() {
  const memo = {}, used = {}, hit = {}, T = q => memo[q] || (memo[q] = trainerPlan(q));
  const roles = x => { const m = musOf(x), o = {}; m.s.forEach(z => { if (HUB_OF[z]) o[HUB_OF[z]] = 0.5; }); m.p.forEach(z => { if (HUB_OF[z]) o[HUB_OF[z]] = 1; }); return Object.entries(o); };
  return {
    // je Übung nur ein Schritt: hat ein anderer Muskel sie schon gekürzt oder verschoben, zählt das hier mit
    hit: (d, x) => hit[d + '|' + x.id + '|' + gripOf(x)], mark: (d, x, n, all) => { hit[d + '|' + x.id + '|' + gripOf(x)] = { n, all }; },
    cut: (g, x, n) => {   // so viele Sätze dürfen weg
      let k = n; roles(x).forEach(([q, r]) => { if (q === g) return; const t = T(q); if (t.has) k = Math.min(k, Math.floor((t.plan - (used[q] || 0) - hubGoal(q)) / r + 1e-9)); }); return Math.max(0, k);
    },
    take: (x, n) => roles(x).forEach(([q, r]) => { used[q] = (used[q] || 0) + r * n; }),
    move: (g, x, to) => roles(x).every(([q, r]) => { if (q === g) return true; const o = T(q).P.D.find(z => z.d === to); return !o || o.ex.reduce((a, e) => a + e.r * int(e.x.sets), 0) + r * int(x.sets) <= hubCap(q); })
  };
}
function trainerCut(g, T, GD) {
  const { P } = T, cap = hubCap(g), goal = hubGoal(g), steps = [];
  const iso = o => o.ex.filter(e => e.r === 1 && exClass(e.x) === 2).sort((a, b) => int(b.x.sets) - int(a.x.sets));
  const load = o => o.ex.reduce((a, e) => a + e.r * int(e.x.sets), 0);
  P.D.forEach(o => {
    let over = load(o) - cap; if (over <= 0) return;
    for (const e of iso(o)) {
      if (over <= 0) break;
      const h = GD.hit(o.d, e.x); if (h) { over -= h.n; continue; }
      const free = P.D.filter(q => q !== o && !q.ex.some(y => y.r > 0) && load(q) + int(e.x.sets) <= cap && GD.move(g, e.x, q.d)).sort((a, b) => load(a) - load(b))[0]
        || P.D.filter(q => q !== o && load(q) + int(e.x.sets) <= cap && !q.ex.some(y => libTarget(st().lib || {}, y.x.id) === libTarget(st().lib || {}, e.x.id)) && GD.move(g, e.x, q.d)).sort((a, b) => load(a) - load(b))[0];
      if (free) { GD.mark(o.d, e.x, int(e.x.sets), false); steps.push({ kind: 'move', k: P.k, d: o.d, to: free.d, id: e.x.id, gr: gripOf(e.x), name: exName(e.x), sets: int(e.x.sets), txt: `${P.short(o.d)} → ${P.short(free.d)} · ${exName(e.x)}`, sub: `an einen anderen Tag · ${int(e.x.sets)} Sätze`, bul: `${exName(e.x)} von ${P.short(o.d)} zu ${P.short(free.d)}` }); over -= int(e.x.sets); continue; }
      const cut = GD.cut(g, e.x, Math.floor(Math.min(over, int(e.x.sets) - 2))); if (cut <= 0) continue; GD.take(e.x, cut); GD.mark(o.d, e.x, cut, true);
      steps.push({ kind: 'sets', k: P.k, d: o.d, id: e.x.id, gr: gripOf(e.x), name: exName(e.x), from: int(e.x.sets), to: int(e.x.sets) - cut, txt: `${P.short(o.d)} · ${exName(e.x)}`, sub: `${int(e.x.sets)} → ${int(e.x.sets) - cut} Sätze`, bul: `${exName(e.x)} ${int(e.x.sets)} → ${int(e.x.sets) - cut}` }); over -= cut;
    }
  });
  let plan = T.plan - P.D.reduce((a, o) => a + o.ex.reduce((b, e) => { const h = e.r ? GD.hit(o.d, e.x) : null; return b + (h && h.all ? e.r * h.n : 0); }, 0), 0);
  if (plan > goal * 1.5) {
    const all = P.D.flatMap(o => iso(o).map(e => ({ o, e }))).filter(({ o, e }) => !steps.some(x => x.id === e.x.id && x.gr === gripOf(e.x)) && !GD.hit(o.d, e.x)).sort((a, b) => int(a.e.x.sets) - int(b.e.x.sets));
    for (const { o, e } of all) {
      if (plan <= goal * 1.5) break;
      if (plan - int(e.x.sets) >= goal && GD.cut(g, e.x, int(e.x.sets)) === int(e.x.sets)) { GD.take(e.x, int(e.x.sets)); GD.mark(o.d, e.x, int(e.x.sets), true); steps.push({ kind: 'remove', k: P.k, d: o.d, id: e.x.id, gr: gripOf(e.x), name: exName(e.x), txt: `${P.short(o.d)} · ${exName(e.x)}`, sub: `entfernen · ${g} dann ${fmtSet(plan - int(e.x.sets))} pro Woche`, bul: `${exName(e.x)} raus` }); plan -= int(e.x.sets); }
      else if (int(e.x.sets) > 2 && GD.cut(g, e.x, 1)) { GD.take(e.x, 1); GD.mark(o.d, e.x, 1, true); steps.push({ kind: 'sets', k: P.k, d: o.d, id: e.x.id, gr: gripOf(e.x), name: exName(e.x), from: int(e.x.sets), to: int(e.x.sets) - 1, txt: `${P.short(o.d)} · ${exName(e.x)}`, sub: `${int(e.x.sets)} → ${int(e.x.sets) - 1} Sätze`, bul: `${exName(e.x)} ${int(e.x.sets)} → ${int(e.x.sets) - 1}` }); plan -= 1; }
    }
  }
  steps.forEach(x => { x.cut = true; });
  return steps;
}
function trainerRate(H) {
  const { G, akku } = H, p = cfg.me, tired = !!(akku && akku.akku <= 66.6), GD = trainerGuard();
  Object.entries(G).forEach(([g, o]) => {
    const T = trainerPlan(g), goal = hubGoal(g), cap = hubCap(g);
    o.plan = Math.round(T.plan * 2) / 2; o.maxD = T.maxD; o.maxDay = T.maxDay; o.hasPlan = T.has;
    o.labels = []; o.bul = []; o.planSteps = []; o.rat = null;
    if (T.has && o.st !== 'n') {
      if (T.plan + 1e-9 < goal) { o.planSteps = hubFill(g, Math.ceil(goal - T.plan)); if (o.planSteps.length) o.bul.push(`Plan ${fmtSet(o.plan)} von ${goal} pro Woche · ${o.planSteps.map(x => x.kind === 'add' ? `${x.name} ${x.again ? 'auch an ' : 'an '}${x.txt.split(' · ')[0]}` : `${x.name} ${x.from} → ${x.to}`).slice(0, 2).join(', ')}`); }
      else if (T.maxD > cap + 1e-9 || T.plan > goal * 1.5) { o.planSteps = trainerCut(g, T, GD); if (o.planSteps.length) o.bul.push(T.maxD > cap + 1e-9 && T.plan <= goal * 1.5 ? `An ${(dl(T.maxDay, p))} ${fmtSet(T.maxD)} Sätze, max. ${cap} · ${o.planSteps.map(x => x.bul).join(', ')}` : `Plan ${fmtSet(o.plan)} von ${goal} pro Woche · ${o.planSteps.map(x => x.bul).join(', ')}`); }
      o.planSteps.forEach(x => { x.hub = { g }; x.wait = tired && !x.cut; });
      if (o.planSteps.length) o.labels.push('PLAN');
    }
    if (o.st === 'm') { o.labels.push('RAT'); o.bul.push(o.pain ? `Schmerzen angegeben · eine Stufe weniger oder schonender tauschen` : `${o.plat.map(e => e.name).join(' und ')} seit 3 Trainings gleich`); }
    if (!o.labels.length && T.has && o.st !== 'n' && o.week < hubMin()) {
      const ds = [...new Set(Object.values(o.ex).filter(e => e.role === 1).flatMap(e => [...e.days]))];
      o.labels.push('HINWEIS'); o.bul.push(ds.length ? `${ds.map(d => dl(d, p)).join(', ')} in 14 Tagen ${H.recent.filter(w => ds.includes(w.data.day)).length}× · Plan passt` : 'Seltener trainiert als geplant · Plan passt');
    }
    // Farbe: Pink Stillstand/Schmerzen, Gelb zu wenig oder zu viel (Plan oder Umsetzung), sonst wie gemacht
    if (o.st !== 'm' && o.st !== 'n' && o.st !== 'g' && o.labels.length) o.st = 'y';
    if (o.st === 'y' && !o.labels.length) o.st = 'c';
  });
  const rows = [];
  if (tired) rows.push({ k: 'y', g: 'Erholung', lb: 'RAT', bul: [`Akku ${akku.akku} % · ${akkuWord(akku.akku).toLowerCase()}`, 'Diese Woche nicht steigern, keine Sätze dazu', 'Plan-Vorschläge mit mehr Sätzen warten'], erm: true });
  const ord = o => (o.st === 'm' ? 0 : o.labels.includes('PLAN') ? 1 : 2);
  Object.entries(G).filter(([, o]) => o.labels.length).sort((a, b) => ord(a[1]) - ord(b[1]) || a[0].localeCompare(b[0], 'de')).forEach(([g, o]) => {
    const wait = o.labels.length === 1 && o.labels[0] === 'PLAN' && o.planSteps.every(x => x.wait);
    rows.push({ k: wait ? 'g' : o.st, g, lb: wait ? 'WARTET' : o.labels.join(' · '), bul: wait ? o.bul.concat('Kommt nach der Erholung') : o.bul, wait });
  });
  if (tired) { const w = rows.filter(r => r.wait); rows.splice(0, rows.length, ...rows.filter(r => !r.wait), ...w); }
  H.rows = rows;
  const seen = new Set();   // gleiche Übung bei zwei Muskeln (z. B. Flys obere + untere Brust) nur einmal
  const all = Object.values(G).flatMap(o => o.planSteps.filter(x => !x.wait));
  H.steps = all.filter(x => { const k = [x.kind, x.k, x.d, x.id || (x.x && x.x.id) || x.bul, x.kind === 'sets' ? '' : x.to].join('|'); if (seen.has(k)) return false; seen.add(k); return true; })
    .map(x => x.kind !== 'sets' ? x : all.filter(y => y.kind === 'sets' && y.d === x.d && y.id === x.id && Math.sign(y.to - y.from) === Math.sign(x.to - x.from)).reduce((m, y) => (Math.abs(y.to - y.from) > Math.abs(m.to - m.from) ? y : m), x));
}
/* 3.11: Cardio-Ziel beim Ziel Ausdauer: 150 Min. je Woche (WHO 2020, moderate Belastung). Gezählt werden Cardio-Übungen der letzten 7 Tage.
   Liefert der Plan weniger (Minuten je Tag × Trainings je Woche / Tage), schlägt „Was zu tun ist“ ein Cardio-Gerät an Tagen ohne Cardio vor. */
function cardioWeek(p = cfg.me) {
  const t0 = Date.now() - 7 * 864e5, by = {}, days = Array(7).fill(0); let n = 0;
  st().workouts.concat(st().extras).filter(w => w.person === p && +new Date(w.ts) >= t0).forEach(w => w.data.entries.forEach(en => {
    if (en.type !== 'ca') return; const m = sum(en.sets.map(z => int(z.r))); if (!m) return;
    n += m; (by[en.exId] = by[en.exId] || { name: en.name, m: 0 }).m += m;
    days[Math.min(6, Math.floor((Date.now() - new Date(w.ts)) / 864e5))] += m;
  }));
  return { n, by, days: days.reverse() };
}
function cardioPlan(p = cfg.me) {
  const k = curPlan(p), pl = planOf(p, k), ds = PD(pl), per = weekGoal(p) / Math.max(1, ds.length);
  const D = ds.map(d => ({ d, m: pl[d].exercises.filter(x => x.type === 'ca').reduce((a, x) => a + int(x.sets) * int(x.min), 0) }));
  return { k, D, week: Math.round(D.reduce((a, o) => a + o.m, 0) * per) };
}
function hubCardio(H) {
  const C = cardioPlan(), k = C.k, short = d => dl(d, cfg.me, k);
  H.cardio = { done: cardioWeek(), plan: C.week };
  if (C.week >= CARDIO_GOAL) return;
  const L = libGet('laufband') || Object.values(st().lib || {}).find(z => z.type === 'ca' && !z.del);
  const free = C.D.filter(o => !o.m);
  const steps = L ? free.map(o => ({ kind: 'add', k, d: o.d, sel: L.id, name: L.name, sets: 1, txt: `${short(o.d)} · ${L.name}`, sub: `Cardio · ${L.min}–${L.max} Min.` })) : [];
  const bul = [`Plan ${C.week} von ${CARDIO_GOAL} Min. pro Woche`];
  if (steps.length) bul.push(`${L.name} an ${steps.map(x => short(x.d)).join(', ')} dazu, die Dauer steigt danach Woche für Woche`);
  else bul.push('Die Dauer steigt Woche für Woche, bis du bei 150 Min. bist');
  H.rows.unshift({ k: 'y', g: 'Cardio', lb: 'PLAN', bul, ca: true });
  H.steps = H.steps.concat(steps);
}
/* Erholung: letzte 2 Wochen gegen deine 6 Wochen davor. Vier Signale: Leistung fällt, mehr Sätze am Limit als sonst,
   letzter Satz bricht unter die Spanne ein, „Erschöpft“/„Schmerzen“ beim Streichen eines Satzes. Notizen zählen nicht.
   Leistungsabfall und steigende Anstrengung bei gleicher Last als Ermüdungszeichen: Zourdos et al. 2016, Helms et al. 2016. */
function hubAkku(p, recent, base) {
  if (recent.length < 2) return null;
  const S = st(), exMin = id => { for (const pl of [planOf(p, 'mine'), planOf(p)]) for (const d of PD(pl)) { const x = pl[d].exercises.find(y => y.id === id); if (x) return int(aimEx(x, p).min); } return 0; };   // 3.10: Spanne des Ziels
  const perf = []; const ids = new Set(recent.flatMap(w => w.data.entries.map(en => en.exId)));
  ids.forEach(id => {
    const hs = (S.hist[p][id] || []).filter(h => !h.deload && !isTimed(h.type) && hubDone(h).length && h.aim === aimOf(p));
    const r = hs.filter(h => new Date(h.ts) >= hubSince(14)), b = hs.filter(h => new Date(h.ts) < hubSince(14) && new Date(h.ts) >= hubSince(56));
    if (!r.length || b.length < 2) return;
    const av = a => a.reduce((x, h) => x + sessionStrength(h, null, p, undefined, true), 0) / a.length, vb = av(b);
    if (vb > 0) perf.push({ id, name: r[r.length - 1].name, ch: av(r) / vb - 1 });
  });
  const pAvg = perf.length ? perf.reduce((a, x) => a + x.ch, 0) / perf.length : 0;
  const limSets = [], drop = [], said = [];
  let fr = 0, fb = 0, lb = 0;
  recent.forEach(w => w.data.entries.forEach(en => {
    const h = { sets: en.sets, feel: en.feel }, done = en.sets.map((s, j) => j).filter(j => int(en.sets[j].r) > 0);
    done.forEach(j => { const f = setFeel(h, j); if (f) { fr++; if (f === 'limit') limSets.push({ w, en, j }); } });
    const mn = exMin(en.exId), lj = done[done.length - 1];
    if (mn && lj != null && !isTimed(en.type) && int(en.sets[lj].r) < mn) drop.push({ w, en, j: lj, mn });
    (en.rm || []).forEach(r => { if (r === 'erschoepft' || r === 'schmerz') said.push({ w, en, r }); });
  }));
  recent.forEach(w => (w.data.out || []).forEach(en => en.rm.forEach(r => { if (r === 'erschoepft' || r === 'schmerz') said.push({ w, en, r }); })));
  base.forEach(w => w.data.entries.forEach(en => { const h = { sets: en.sets, feel: en.feel }; en.sets.forEach((s, j) => { if (int(s.r) > 0) { const f = setFeel(h, j); if (f) { fb++; if (f === 'limit') lb++; } } }); }));
  const share = fr ? limSets.length / fr : 0, normal = fb >= 10 ? lb / fb : 0.15;
  const cl = v => Math.max(0, Math.min(1, v));
  const sc = { perf: cl(-pAvg / 0.05), lim: cl((share - normal) / 0.25), drop: cl(drop.length / 3), said: cl(said.length / 3) };
  const tired = Math.round(100 * (0.35 * sc.perf + 0.30 * sc.lim + 0.15 * sc.drop + 0.20 * sc.said));
  return { tired, akku: 100 - tired, perf, pAvg, limSets, share, normal, fr, drop, said, sc };
}
const akkuWord = a => (a > 66.6 ? 'Erholt' : a > 33.3 ? 'Etwas müde' : 'Erholung nötig');
const akkuCol = a => AKKU_C[a > 66.6 ? 2 : a > 33.3 ? 1 : 0];
const sigCol = v => AKKU_C[v >= 0.66 ? 0 : v >= 0.33 ? 1 : 2];
function hubFig(view, sel) {
  const { G } = hubData();
  const paths = BODY[view].map(([k, d]) => {
    const g = HUB_OF[k], s = G[g] ? G[g].st : 'g', ring = sel && g === sel;
    if (sel && g !== sel) return `<path data-m="${k}" d="${d}" fill="#2a2a2f" stroke="#4a4a52" stroke-width=".7"/>`;   // 3.10: andere Muskeln grau
    const dim = '';
    if (s === 'n') return `<path data-m="${k}" d="${d}" fill="rgba(0,0,0,0)" stroke="#fff" stroke-opacity=".55" stroke-width=".9" stroke-dasharray="2 1.6"${dim}/>`;
    return `<path data-m="${k}" d="${d}" fill="${HUB_C[s]}" stroke="${ring ? '#fff' : '#8a8a92'}" stroke-width="${ring ? 1.4 : 0.7}"${dim}/>`;
  }).join('');
  return `<svg viewBox="${sel ? '0 40 200 400' : '12 42 176 398'}"${sel ? '' : ' data-vb="12 42 176 398"'} role="img" aria-label="${view === 'front' ? 'Vorderseite' : 'Rückseite'}"><path d="${BODY.sil}" fill="#1b1b1f" stroke="rgba(255,255,255,.18)" stroke-width="1"/>${paths}</svg>`;
}
const akkuSvg = a => `<svg width="52" height="28" viewBox="0 0 52 28" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="44" height="25" rx="6" stroke="#fff" stroke-opacity=".7" stroke-width="2"/><rect x="47.5" y="9" width="3" height="10" rx="1.5" fill="#fff" fill-opacity=".7"/>${a == null ? '' : `<rect x="5" y="5" width="${Math.max(2, Math.round(38 * a / 100))}" height="18" rx="3" fill="${akkuCol(a)}"/>`}</svg>`;
// 3.11: Karte „Wiedereinstieg“ auf Start (Design ST-32, ersetzt „Sanfter Wiedereinstieg“)
function gapCard(p) {
  const g = gapState(p); if (!g) return '';
  const what = aimOf(p) === 'aus' ? 'Zeit' : 'Gewicht';
  const t = g.after === 0 ? `${g.label} seit deinem letzten Training. Heute ${what} −${g.pct} %${what === 'Gewicht' ? ', Wiederholungen unten in der Spanne' : ''}. ${g.phase ? 'Danach findet BUILT in 3 Trainings dein Arbeitsgewicht.' : 'Im nächsten Training noch einmal gleich, danach normal weiter.'}`
    : g.phase ? `Training ${g.after + 1} von ${g.N} nach der Pause. BUILT findet gerade dein Arbeitsgewicht.` : 'Heute noch einmal das Gewicht vom letzten Training, danach normal weiter.';
  return `<div class="deload"><b>Wiedereinstieg</b><span class="muted">${t}</span></div>`;
}
function hubCard() {
  if (!st().workouts.some(w => w.person === cfg.me)) return '';
  const H = hubData(), { G, akku } = H, cnt = k => Object.values(G).filter(o => o.st === k).length, aim = aimOf();
  // Akku einzeilig. Sammelt Daten mit Datum, ab wann er rechnen kann; im Wiedereinstieg kein Prozent.
  const back = !!gapState() || (aimInfo() && aimInfo().back && phaseLen() && st().workouts.filter(w => w.person === cfg.me).length < phaseLen());
  const er = back ? `<div class="er glass">${akkuSvg(null)}<span class="ew"><span>Akku</span><b>Wiedereinstieg</b></span></div>`
    : akku ? `<button class="er glass" data-act="hub-erm">${akkuSvg(akku.akku)}<span class="ew"><span>Akku ${akku.akku} %</span><b>${akkuWord(akku.akku)}</b></span><span class="chev">›</span></button>`
    : `<div class="er glass">${akkuSvg(null)}<span class="ew"><span>Akku</span><b>Sammelt Daten${akkuFrom() ? ' · ab ca. ' + akkuFrom() : ''}</b></span></div>`;
  // 3.11: Cardio-Zeile unter dem Akku, nur beim Ziel Ausdauer (Herz, Minuten, Balken je Tag der letzten 7 Tage)
  const cw = aim === 'aus' ? cardioWeek() : null, cmax = cw ? Math.max(30, ...cw.days) : 1;
  const car = cw ? `<button class="er glass cardio" data-act="hub-ca"><span class="ch">${AIM_ICON.aus}</span><span class="ew"><span>Cardio</span><b>${cw.n} von ${CARDIO_GOAL} Min.</b></span><span class="cb" aria-hidden="true">${cw.days.map(m => `<i style="height:${m ? Math.max(12, Math.round(m / cmax * 100)) : 6}%"${m ? ' class="on"' : ''}></i>`).join('')}</span><span class="chev">›</span></button>` : '';
  const lg = [['m', 'handeln'], ['y', 'auffällig'], ['c', 'läuft'], ['g', 'nicht trainiert'], ['n', 'sammelt Daten']].filter(([k]) => cnt(k)).map(([k, t]) => `<button type="button" class="lgb${hubLg && hubLg.k === k ? ' on' : ''}" data-act="hub-lg" data-k="${k}"><i ${k === 'n' ? 'class="n"' : `style="background:${HUB_C[k]}"`}></i>${cnt(k)} ${t}</button>`).join('');
  const E = st().workouts.filter(w => w.person === cfg.me && (w.data.aim || 'muskel') === aim && (!H.since || new Date(w.ts) >= H.since)).length, N = phaseLen();
  const ein = N && E < N ? `<span class="small tein">Einstieg · noch ${N - E} ${N - E === 1 ? 'Training' : 'Trainings'}</span>` : '';
  const S = hubSet(), sub = H.since && aimInfo() && aimInfo().prev && Date.now() - H.since < 14 * 864e5 ? `Neues Ziel seit ${H.since.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} · Wochenziel ${S.goal[1]}–${S.goal[0]} Sätze` : `Wochenziel ${S.goal[1]}–${S.goal[0]} ${aim === 'kraft' ? 'schwere Sätze' : 'Sätze je Muskel'} · letzte 14 Tage`;
  const rows = H.rows || [], all = hubAllOpen, show = all ? rows : rows.slice(0, 4);
  const list = rows.length ? `<div class="tdl"><span class="eyebrow">Was zu tun ist · ${rows.length}</span>${show.map(r => `<button type="button" class="tlr"${r.wait ? ' style="opacity:.45"' : ''} data-act="${r.erm ? 'hub-erm' : r.ca ? 'hub-ca' : 'hub-mus'}" data-g="${esc(r.g)}"><i style="background:${HUB_C[r.k] || HUB_C.y}"></i><b>${esc(r.g)}</b><span class="lb">${esc(r.lb)}</span><ul class="tb">${r.bul.map(x => `<li>${esc(x)}</li>`).join('')}</ul></button>`).join('')}${rows.length > 4 ? `<button class="btn small more" data-act="hub-more">${all ? 'Weniger anzeigen' : `Alle ${rows.length} anzeigen`}</button>` : ''}</div>` : '';
  const n = (H.steps || []).length, cuts = (H.steps || []).every(x => x.cut);
  const btn = n ? `<button class="btn primary" data-act="hub-apply">${n} ${akku && akku.akku <= 66.6 && cuts ? (n === 1 ? 'Kürzung' : 'Kürzungen') : n === 1 ? 'Planänderung' : 'Planänderungen'} übernehmen</button><span class="small muted" style="text-align:center;margin-top:-6px">${(H.rows || []).some(r => r.wait) ? 'Mehr Sätze erst, wenn du erholt bist.' : 'Öffnet deinen Plan mit den Änderungen. Hinweise ändern nichts.'}</span>` : '';
  return `<section class="card hub" id="hub"><div style="display:flex;flex-direction:column;gap:2px"><b class="thead"><span class="tag beta">Beta</span>Dein Trainer<button type="button" class="tgoal" data-act="aim-open" aria-label="Ziel ändern: ${AIM_NAME[aim]}">${AIM_ICON[aim]}</button></b>${ein}<span class="small muted">${sub}</span></div>${er}${car}
    <div><div class="zs hubzs" data-tap="hub" data-max="4"><div class="figs"><div class="hubfig">${hubFig('front')}</div><div class="hubfig">${hubFig('back')}</div></div><button type="button" class="zpl" data-zreset>1,0×</button></div>
    <div class="figs fll"><span class="fl">VORNE</span><span class="fl">HINTEN</span></div></div>
    <div class="lg">${lg}</div><span class="small muted hubcap" id="hubcap" style="text-align:center">${hubLg && hubLg.cap ? esc(hubLg.cap) : 'Muskel antippen · 2 Finger zoomen'}</span>${list}${btn}</section>`;
}
let hubAllOpen = false;
// Ab wann der Akku rechnen kann: 2 Trainings in den letzten 14 Tagen und ein Vergleich aus den Wochen davor (erstes Training + 14 Tage)
function akkuFrom() {
  const aim = aimOf(), ws = st().workouts.filter(w => w.person === cfg.me && (w.data.aim || 'muskel') === aim);
  const t = Math.max(ws.length ? new Date(ws[0].ts).getTime() + 15 * 864e5 : Date.now() + 15 * 864e5, Date.now() + 864e5);
  return new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
}
// Alle PLAN-Punkte in den Plan eintragen, nicht speichern: Der Plan öffnet sich ausgefüllt, du prüfst und speicherst
function hubApplyPlan() {
  const steps = (hubData().steps || []).slice(); if (!steps.length) return;
  const k = steps[0].k; planKind = k;
  if (builder && builder.kind === k && builderDirty()) { toast('Im Plan gibt es noch ungespeicherte Änderungen. Speichere oder verwirf sie zuerst.'); return; }
  builder = null; ensureBuilder();
  const days = new Set(); let ok = 0;
  steps.forEach(sp => { if (hubApplyStep(sp)) { days.add(sp.d); if (sp.kind === 'move') days.add(sp.to); ok++; } });
  [...days].forEach(d => { builder.day = d; markDirty(); });
  builder.day = [...days][0] || builder.day;
  location.hash = '#plan'; render();
  toast(ok === 1 ? '1 Änderung eingetragen. Prüfen und speichern.' : `${ok} Änderungen eingetragen. Prüfen und speichern.`);
}
function hubSpark(p, id, gr) {
  const hs = (st().hist[p][id] || []).filter(h => !h.deload && (gr == null || (h.gr || '') === gr) && new Date(h.ts) >= hubSince(56) && hubDone(h).length);
  const v = hs.map(h => sessionStrength(h, null, p, undefined, true)).filter(x => x > 0);
  if (v.length < 2) return { svg: '<span></span>', pc: '–' };
  const W = 70, H = 26, mn = Math.min(...v), mx = Math.max(...v), Y = x => H - 3 - (x - mn) / ((mx - mn) || 1) * (H - 6);
  const ch = v[v.length - 1] / v[0] - 1, pc = `${ch > 0.004 ? '+' : ch < -0.004 ? '−' : '±'}${Math.abs(Math.round(ch * 100))} %`;
  return { ch, pc, svg: `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline points="${v.map((x, i) => `${(i / (v.length - 1) * (W - 4) + 2).toFixed(1)},${Y(x).toFixed(1)}`).join(' ')}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>` };
}
const hubX = `<button type="button" class="iconbtn" data-act="mclose" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button>`;
const hubPill = s => `<span class="stp" style="color:${s === 'g' || s === 'n' ? 'var(--dim)' : HUB_C[s]}"><i ${s === 'n' ? 'class="n"' : `style="background:${HUB_C[s]}"`}></i>${HUB_LBL[s]}</span>`;
const fmtSet = v => String(v).replace('.', ',');
/* ---------- 3.9.9: Vorschläge passend zum Plan ----------
   Jede Bibliotheksübung hat ein Bewegungsmuster, ähnliche Muster bilden eine Familie (Doc „BUILT · Bewegungsmuster und Vorschläge“, Manu 20.12.2026).
   Höchstens 2 Übungen derselben Familie pro Trainingstag: etwas Abwechslung hilft, zu viel Wechsel bremst
   (Kassiano et al. 2022, PMID 35438660; Fonseca et al. 2014). Fehlende Sätze erst auf bestehende Übungen, gleichmäßig auf die Tage
   (Sätze auf 2 Tage verteilt mindestens gleichwertig: Schoenfeld et al. 2016/2019), erst an der Obergrenze pro Training eine neue Übung
   aus einer anderen Familie. Tausch bei Stillstand = gleiches Muster, andere Variante (Gerät, dann Übung). Kondition zählt nicht. */
const LIB_PAT = (() => {
  const g = {
    'Brust drücken|flach': 'bankdruecken kh-bankdruecken brustpresse liegestuetze',
    'Brust drücken|schräg': 'schraegbank lh-schraegbank',
    'Brust drücken|unten': 'negativbank dips',
    'Brust isoliert|fly': 'kabelflys butterfly kh-flys',
    'Über Kopf drücken|druck': 'schulterdruecken military-press',
    'Schulter heben|seitlich': 'seitheben seitheben-kabel aufrechtes-rudern',
    'Schulter heben|vorne': 'frontheben',
    'Hintere Schulter|hinten': 'reverse-flys facepulls rear-delt-rudern',
    'Nacken|shrug': 'shrugs',
    'Ziehen von oben|vertikal': 'klimmzuege klimmzuege-eng latzug latzug-eng',
    'Rudern|horizontal': 'lh-rudern kh-rudern kabelrudern t-bar-rudern maschinenrudern rudern-koerper',
    'Pullover|gestreckt': 'pullover kabel-pullover',
    'Trizeps|über Kopf': 'ueberkopf-trizeps french-press',
    'Trizeps|unten': 'trizeps-seil trizeps-stange kickbacks',
    'Trizeps|drücken': 'enges-bankdruecken bankdips',
    'Bizeps|curl': 'sz-curls kh-curls kabel-curls schraegbank-curls konzentrationscurls scott-curls',
    'Bizeps|neutral': 'hammer-curls reverse-curls',
    'Unterarme|handgelenk': 'handgelenk-curls',
    'Kniebeuge|beidbeinig': 'kniebeugen frontkniebeugen goblet-squat hackenschmidt beinpresse',
    'Kniebeuge|einbeinig': 'ausfallschritte bulgarian step-ups',
    'Beinstrecker|strecken': 'beinstrecker',
    'Hüfte strecken|hinge': 'kreuzheben rdl hyperextensions kb-swings',
    'Hüfte strecken|stoß': 'hip-thrust',
    'Beinbeuger|beugen': 'beinbeuger beinbeuger-sitzend',
    'Hüfte seitlich|ab': 'abduktoren',
    'Hüfte seitlich|an': 'adduktoren',
    'Waden|gestreckt': 'wadenheben',
    'Waden|gebeugt': 'wadenheben-sitzend',
    'Schienbein|fuß': 'tibialis',
    'Bauch|einrollen': 'crunches kabel-crunch',
    'Bauch|hängend': 'beinheben knieheben beinheben-stuetz knieheben-stuetz',
    'Bauch|halten': 'plank plank-knie plank-bein plank-diagonal plank-erhoeht ab-wheel',
    'Bauch|stütz': 'l-sit tuck-sit l-sit-einbein v-sit',
    'Bauch seitlich|drehen': 'russian-twist pallof holzhacker',
    'Bauch seitlich|halten': 'seitstuetz seitstuetz-knie seitstuetz-stern seitstuetz-erhoeht seitstuetz-hueftheben copenhagen'
  };
  const o = {}; Object.entries(g).forEach(([k, v]) => { const [f, m] = k.split('|'); v.split(' ').forEach(id => { o[id] = { f, m: f + '|' + m }; }); });
  return o;
})();
// Muster einer Übung: Bibliothek (zusammengelegte → Ziel), eigene Übungen über ihre Vorlage, sonst eigene Familie
function patOf(id) {
  const lib = st().lib || {}, k = libTarget(lib, id), L = lib[k];
  return LIB_PAT[k] || LIB_PAT[id] || (L && L.tpl && LIB_PAT[L.tpl]) || (L && L.kond ? null : { f: 'x:' + k, m: 'x:' + k });
}
let HUB_STEPS = [];
function hubPlan(g) {
  const k = curPlan(), pl = planOf(cfg.me, k), days = PD(pl).filter(d => !caDay(pl[d])), cap = hubCap(g);
  const role = x => { if (x.type === 'ca') return 0; const m = musOf(x); return m.p.some(z => HUB_OF[z] === g) ? 1 : m.s.some(z => HUB_OF[z] === g) ? 0.5 : 0; };   // 3.11: Cardio zählt nicht
  const D = days.map(d => {
    const ex = pl[d].exercises.map((x, i) => ({ x, i, r: role(x), pt: patOf(x.id) }));
    const fam = {}; ex.forEach(e => { if (e.pt) fam[e.pt.f] = (fam[e.pt.f] || 0) + 1; });
    return { d, ex, fam, load: ex.reduce((a, e) => a + e.r * int(e.x.sets), 0) };
  });
  const inPlan = new Set(D.flatMap(o => o.ex.map(e => libTarget(st().lib || {}, e.x.id))));
  const famPlan = {}; D.forEach(o => Object.entries(o.fam).forEach(([f, n]) => { famPlan[f] = (famPlan[f] || 0) + n; }));
  return { k, pl, D, cap, inPlan, famPlan, short: d => (pl[d] && pl[d].short) || DAY_SHORT[d] };
}
// Fehlende Sätze: erst bestehende Übungen +1 (Tag mit weniger Sätzen zuerst), dann neue Übung aus einer anderen Familie
function hubFill(g, miss) {
  const P = hubPlan(g), steps = [], add = {};
  while (miss > 0) {
    const c = P.D.filter(o => o.load + 1 <= P.cap && o.ex.some(e => e.r === 1 && int(e.x.sets) + (add[o.d + e.i] || 0) < 10)).sort((a, b) => a.load - b.load)[0];
    if (!c) break;
    const e = c.ex.filter(y => y.r === 1 && int(y.x.sets) + (add[c.d + y.i] || 0) < 10).sort((a, b) => (int(a.x.sets) + (add[c.d + a.i] || 0)) - (int(b.x.sets) + (add[c.d + b.i] || 0)))[0];
    add[c.d + e.i] = (add[c.d + e.i] || 0) + 1; c.load += 1; miss--;
  }
  P.D.forEach(o => o.ex.forEach(e => { const n = add[o.d + e.i]; if (n) steps.push({ kind: 'sets', k: P.k, d: o.d, id: e.x.id, gr: gripOf(e.x), name: exName(e.x), from: int(e.x.sets), to: int(e.x.sets) + n, txt: `${P.short(o.d)} · ${exName(e.x)}`, sub: `${int(e.x.sets)} → ${int(e.x.sets) + n} Sätze` }); }));
  // Übung aus dem Plan zusätzlich an einen Tag, an dem sie noch fehlt (verteilt die Sätze über die Woche)
  if (miss > 0) {
    const lt = id => libTarget(st().lib || {}, id), have = P.D.flatMap(o => o.ex.filter(e => e.r === 1).map(e => e.x));
    for (const x of have) {
      if (miss <= 0) break;
      const pt = patOf(x.id), o = P.D.filter(q => q.load < P.cap && !q.ex.some(e => lt(e.x.id) === lt(x.id)) && (!pt || (q.fam[pt.f] || 0) < 2)).sort((a, b) => a.load - b.load)[0];
      if (!o) continue;
      const L = libGet(x.id); if (!L) continue;
      const n = Math.max(2, Math.min(P.cap - o.load, miss)); miss -= n; o.load += n; if (pt) o.fam[pt.f] = (o.fam[pt.f] || 0) + 1;
      steps.push({ kind: 'add', k: P.k, d: o.d, sel: L.id, name: L.name, sets: n, txt: `${P.short(o.d)} · ${L.name}`, again: true, sub: `auch an diesem Tag · ${n}×${L.min}–${L.max}${isTimed(L.type) ? ' s' : ''}` });
    }
  }
  if (miss > 0) {
    const lib = Object.values(st().lib || {}).filter(L => !L.del && !L.into && !L.hidden && !L.kond && L.p.some(z => HUB_OF[z] === g) && !P.inPlan.has(L.id) && (!L.owner || L.owner === cfg.me));
    const ok = (L, o) => { const pt = patOf(L.id); return !pt || (o.fam[pt.f] || 0) < 2; };
    const order = P.D.slice().sort((a, b) => a.load - b.load);
    const L = lib.filter(L => order.some(o => ok(L, o))).sort((a, b) => ((P.famPlan[(patOf(a.id) || {}).f] || 0) - (P.famPlan[(patOf(b.id) || {}).f] || 0)) || (a.seed === b.seed ? 0 : a.seed ? -1 : 1) || (a.p.length - b.p.length) || (LIB_BIG.has(a.id) - LIB_BIG.has(b.id)))[0];
    if (L) {
      const tgt = order.filter(o => ok(L, o) && o.load < P.cap);
      const two = miss >= 4 && tgt.length >= 2 ? tgt.slice(0, 2) : tgt.slice(0, 1);
      let left = miss;
      two.forEach((o, j) => { const n = Math.max(2, Math.min(P.cap - o.load, Math.ceil(left / (two.length - j)))); left -= n;
        steps.push({ kind: 'add', k: P.k, d: o.d, sel: L.id, name: L.name, sets: n, txt: `${P.short(o.d)} · ${L.name}`, sub: `neu · ${n}×${L.min}–${L.max}${isTimed(L.type) ? ' s' : ''}` }); });
    }
  }
  return steps;
}
// Tausch im selben Muster: erst anderes Gerät derselben Bewegung, dann andere Übung im Muster (bei Schmerzen bevorzugt Maschine/Kabel)
function hubSwapStep(g, exId, soft, gr) {
  const P = hubPlan(g), lib = st().lib || {}, tid = libTarget(lib, exId);
  for (const o of P.D) {
    const e = o.ex.find(y => libTarget(lib, y.x.id) === tid && (gr == null || gripOf(y.x) === gr)); if (!e) continue;
    const cur = myGear(e.x) || gearOf(e.x), gs = (LIB_GEARS[tid] || []).filter(z => z !== cur), gentle = ['st', 'pm', 'ca'];
    const gName = z => (GEAR.find(q => q[0] === z) || [0, z])[1];
    const gPick = soft ? gs.find(z => gentle.includes(z)) : gs[0];
    if (gPick && e.x.type === 'kg') return { kind: 'gear', k: P.k, d: o.d, id: e.x.id, gr: gripOf(e.x), gear: gPick, txt: `${P.short(o.d)} · ${exName(e.x)}`, sub: `${gName(cur) || 'Gerät'} → ${gName(gPick)}` };
    const pt = patOf(tid); if (!pt) return null;
    const alts = Object.values(lib).filter(L => !L.del && !L.into && !L.hidden && L.id !== tid && (patOf(L.id) || {}).m === pt.m && !o.ex.some(y => libTarget(lib, y.x.id) === L.id) && (!L.owner || L.owner === cfg.me));
    const alt = (soft ? alts.find(L => gentle.includes(GEAR_DEFAULT[L.id])) : null) || alts[0];
    return alt ? { kind: 'replace', k: P.k, d: o.d, id: e.x.id, gr: gripOf(e.x), sel: alt.id, name: alt.name, txt: `${P.short(o.d)} · ${exName(e.x)}`, sub: `→ ${alt.name}` } : null;
  }
  return null;
}
// Selten bis „1“ bewertet: in den letzten 3 normalen Trainings der Übung weniger als ein Drittel der Sätze bei 1 oder Limit
function hubLowEffort(exId, type, gr) {
  const p = cfg.me, ns = normalSessions(p, exId, type, gr ? `~${gr}~` : '').slice(-3); let n = 0, hard = 0;
  ns.forEach(h => h.sets.forEach((s, j) => { if (int(s.r) > 0) { const f = setFeel(h, j); if (f) { n++; if (f === 'passt' || f === 'limit') hard++; } } }));
  return n >= 4 && hard / n < 1 / 3;
}
// Knopf: Plan-Formular schon ausgefüllt öffnen, immer fest im Plan; im Crew-Plan steht der Schalter auf „Nur für mich“
/* 3.9.9: Übernommene Vorschläge je Muskel (auf diesem Gerät). Nach dem ersten übernommenen Schritt bleibt die Liste stehen,
   übernommene Schritte zeigen „✓ Hinzugefügt“. Ein neuer Vorschlag kommt erst nach 3 Trainings mit diesem Muskel
   (die 14-Tage-Rechnung braucht Zeit, bis eine Planänderung sichtbar wird; Manu 20.12.2026). */
const HUB_WAIT = 3;
const hubDoneKey = () => 'hb.hubdone.' + cfg.me;
const hubDoneAll = () => { try { return JSON.parse(localStorage.getItem(hubDoneKey())) || {}; } catch (e) { return {}; } };
const hubDoneSave = o => { try { localStorage.setItem(hubDoneKey(), JSON.stringify(o)); } catch (e) {} };
function hubSince3(g, ts) {
  return st().workouts.filter(w => w.person === cfg.me && new Date(w.ts) > new Date(ts) && w.data.entries.some(en => hubDone(en).length && musOf(musX(en)).p.some(k => HUB_OF[k] === g))).length;
}
function hubFrozen(g) {
  const all = hubDoneAll(), o = all[g]; if (!o) return null;
  const n = hubSince3(g, o.ts);
  if (n >= HUB_WAIT) { delete all[g]; hubDoneSave(all); return null; }
  return { ...o, n };
}
function hubMark(g, steps, idx) {
  const all = hubDoneAll(), o = all[g] || { ts: new Date().toISOString(), steps: steps.map(s => ({ ...s, done: false })) };
  idx.forEach(i => { if (o.steps[i]) o.steps[i].done = true; });
  all[g] = o; hubDoneSave(all);
}
// Tausch gilt je Übung, nicht je Muskel: Eine getauschte Übung (Gerät oder Übung) bekommt in keinem Muskel einen neuen Tausch,
// bis sie 3 Trainings damit hinter sich hat. Gerätewechsel setzt auch dein Gerät für diese Bewegung (eigene Verlaufslinie je Gerät).
function hubLockSwap(sp) {
  if (sp.kind !== 'gear' && sp.kind !== 'replace') return;
  sp.locked = true;
  const all = hubDoneAll(), L = all._ex = all._ex || {}, tid = libTarget(st().lib || {}, sp.id);
  L[tid] = { ts: sp.tsFrom || new Date().toISOString(), step: { ...sp, done: true, hub: undefined }, nid: sp.kind === 'replace' ? sp.sel : tid };
  hubDoneSave(all);
  const gx = { id: tid, type: 'kg', gear: sp.gear, ...(sp.gr ? { grip: sp.gr } : {}) };
  if (sp.kind === 'gear' && myGear(gx) !== sp.gear) addEvent('gear_pref', { exId: tid, g: sp.gear, ...grKey(gx) }, `${sp.txt.split(' · ').pop()}: ${gearLabel(sp.gear)}`);
}
function hubSwapLocked(exId) {
  const all = hubDoneAll(), L = (all._ex || {})[libTarget(st().lib || {}, exId)]; if (!L) return null;
  const n = st().workouts.filter(w => w.person === cfg.me && new Date(w.ts) > new Date(L.ts) && w.data.entries.some(en => libTarget(st().lib || {}, en.exId) === L.nid && hubDone(en).length)).length;
  if (n >= HUB_WAIT) { delete all._ex[libTarget(st().lib || {}, exId)]; hubDoneSave(all); return null; }
  return { ...L, n };
}
// Einen Schritt direkt in den Plan schreiben (für „Alle übernehmen“), wie das Formular es täte
function hubApplyStep(sp) {
  const w = builder.work[sp.d]; if (!w) return false;
  const i = sp.id ? exIx(w.exercises, sp.id, sp.gr) : -1, me = sp.k === 'crew';
  const fromLib = (L, old) => ({ id: L.id, name: L.name, type: L.type, sets: old ? old.sets : sp.sets, min: L.min, max: L.max, step: isTimed(L.type) ? 0 : old && old.step > 0 ? old.step : 2.5, cue: L.cue, video: L.video, image: '', warmup: false, gear: L.type === 'kg' ? GEAR_DEFAULT[L.id] || '' : '', personal: me, muscles: { p: L.p.slice(), s: L.s.slice() } });
  if (sp.kind === 'add') { const L = libGet(sp.sel); if (!L || w.exercises.some(x => x.id === L.id)) return false; w.exercises.push(fromLib(L)); return true; }
  if (i < 0) return false;
  const x = w.exercises[i];
  if (sp.kind === 'sets') { x.sets = sp.to; w.exercises.forEach(y => { if (x.ss && y.ss === x.ss) y.sets = sp.to; });   // Supersatz: Runden gelten für beide
    if (me) x.personal = true; return true; }
  if (sp.kind === 'remove') { w.exercises.splice(i, 1); return true; }
  if (sp.kind === 'move') { const w2 = builder.work[sp.to]; if (!w2 || w2.exercises.some(y => y.id === x.id && gripOf(y) === gripOf(x))) return false; w.exercises.splice(i, 1); delete x.ss; w2.exercises.push({ ...x, ...(me ? { personal: true } : {}) }); return true; }
  if (sp.kind === 'gear') { x.gear = sp.gear; if (me) x.personal = true; return true; }
  if (sp.kind === 'replace') { const L = libGet(sp.sel); if (!L) return false; w.exercises.splice(i, 1, { ...fromLib(L, x), replaces: x.id, ...(x.ss && L.type !== 'ca' ? { ss: x.ss } : {}) }); return true; }
  return false;
}
function hubApplyAll(g) {
  const fr = hubFrozen(g), steps = fr ? fr.steps : HUB_STEPS, open = steps.map((s, i) => [s, i]).filter(([s]) => !s.done);
  if (!open.length) return;
  const k = open[0][0].k; planKind = k;
  if (builder && builder.kind === k && builderDirty()) { toast('Im Plan gibt es noch ungespeicherte Änderungen. Speichere oder verwirf sie zuerst.'); return; }
  builder = null; ensureBuilder();
  const days = new Set(), ok = [];
  open.forEach(([s, i]) => { if (hubApplyStep(s)) { days.add(s.d); if (s.kind === 'move') days.add(s.to); ok.push(i); hubLockSwap(s); } });
  days.forEach(d => { builder.day = d; markDirty(); });
  savePlan();
  hubMark(g, steps, ok);
  toast(ok.length === 1 ? 'Im Plan gespeichert.' : `${ok.length} Änderungen im Plan gespeichert.`);
  hubMus(g);
}
function hubGo(sp) {
  closeModal();
  const go = () => {
    planKind = sp.k;
    if (!builder || builder.kind !== sp.k || !builderDirty()) builder = null;
    ensureBuilder();
    if (!builder.work[sp.d]) return;
    builder.day = sp.d; render();
    const w = builder.work[sp.d], i = sp.id ? exIx(w.exercises, sp.id, sp.gr) : -1;
    const mode = sp.kind === 'add' ? 'add' : sp.kind === 'replace' ? 'replace' : 'edit';
    if (mode !== 'add' && i < 0) return;
    const vals = { ...(sp.k === 'crew' ? { who: 'me' } : {}) };
    if (sp.kind === 'sets') vals.sets = sp.to;
    if (sp.kind === 'gear') vals.gear = sp.gear;
    if (sp.kind === 'add') { const L = libGet(sp.sel); vals.sets = sp.sets; if (L) { vals.min = L.min; vals.max = L.max; vals.gear = GEAR_DEFAULT[L.id] || ''; } }
    if (sp.kind === 'replace') { const L = libGet(sp.sel), old = w.exercises[i]; vals.sets = old.sets; if (L) { vals.min = L.min; vals.max = L.max; vals.gear = GEAR_DEFAULT[L.id] || ''; } }
    PK = { ctx: 'plan', mode, i: mode === 'add' ? undefined : i, x: mode === 'replace' ? w.exercises[i] : null, day: sp.d, sel: mode === 'edit' ? w.exercises[i].id : sp.sel, q: '', group: 'Alle', exclude: fullIds(w.exercises), day_: w.exercises.filter((y, n) => mode === 'add' || n !== i), vals, hub: sp.hub };
    exerciseForm(mode, mode === 'add' ? undefined : i, true);
  };
  if (location.hash !== '#plan') { window.addEventListener('hashchange', go, { once: true }); location.hash = '#plan'; } else go();
}
const hubStepRows = (steps, off = 0) => steps.map((sp, n0, _a, n = n0 + off) => `<div class="ex hstep${sp.done ? ' hok' : ''}"><span>${esc(sp.txt)}<small>${esc(sp.sub)}</small></span>${sp.done ? `<button class="btn small hdone" disabled>${ICON.check}${sp.kind === 'add' ? 'Hinzugefügt' : sp.kind === 'sets' ? 'Übernommen' : 'Getauscht'}</button>` : `<button class="btn small" data-act="hub-go" data-n="${n}"${sp.wait ? ' disabled' : ''}>${sp.kind === 'add' ? 'Hinzufügen' : sp.kind === 'sets' || sp.kind === 'remove' || sp.kind === 'move' ? 'Übernehmen' : 'Tauschen'}</button>`}</div>`).join('');
function hubMus(g) {
  // 3.9.9.1: Tausche aus 3.9.9 nachziehen (Sperre je Übung + dein Gerät setzen)
  { const all = hubDoneAll(), todo = [];
    Object.entries(all).forEach(([k, o]) => { if (k !== '_ex' && o && o.steps) o.steps.forEach(x => { if (x.done && !x.locked && (x.kind === 'gear' || x.kind === 'replace')) { x.locked = true; todo.push({ ...x, tsFrom: o.ts }); } }); });
    if (todo.length) { hubDoneSave(all); todo.forEach(x => hubLockSwap(x)); } }
  const { G } = hubData(), o = G[g], s = o.st, p = cfg.me, goal = hubGoal(g), col = s === 'g' || s === 'n' ? '#8a8a92' : HUB_C[s];
  const view = BODY.front.some(([k]) => HUB_OF[k] === g) ? 'front' : 'back';
  const exs = Object.values(o.ex).sort((a, b) => b.role - a.role || b.n - a.n);
  const daysTxt = e => [...e.days].map(d => esc(dl(d, p))).join(', ');
  const rows = exs.map(e => { const sp = hubSpark(p, e.id, e.gr); return `<div class="ex"><span>${esc(e.name)}<small>${e.role === 1 ? 'Hauptmuskel' : 'Hilfsmuskel, zählt halb'} · ${e.n} ${e.n === 1 ? 'Satz' : 'Sätze'} an ${daysTxt(e)}</small></span><span style="color:${col}">${sp.svg}</span><span class="pc" style="color:${col}">${sp.pc}</span></div>`; }).join('');
  let why = '', tip = '', btn = '', steps = [];
  const plan = '<button class="btn small" data-act="hub-plan">Im Plan anpassen</button>';
  const fillTxt = st_ => { const ks = new Set(st_.map(x => x.kind === 'add' && x.again ? 'again' : x.kind));
    if (ks.size > 1) return 'So kommst du hin:';
    if (ks.has('sets')) return st_.length > 1 ? 'Je einen Satz mehr, gleichmäßig auf die Tage verteilt:' : 'Mehr Sätze bei dieser Übung:';
    if (ks.has('again')) return 'Verteil die Sätze auf einen zweiten Tag:';
    return st_.length > 1 ? 'Eine neue Übung, verteilt auf zwei Tage:' : 'Eine neue Übung dazu:'; };
  if (s === 'g') {
    why = o.week ? `Weniger als 2 Sätze pro Woche. ${exs.map(e => esc(e.name)).join(' und ')} ${exs.length === 1 ? 'trifft' : 'treffen'} ihn nur am Rand.` : 'In den letzten 14 Tagen nicht trainiert.';
    steps = hubFill(g, Math.ceil(hubMin() - o.week));
    if (steps.length) tip = fillTxt(steps);
    else { const lib = Object.values(st().lib || {}).filter(L => !L.del && !L.into && L.p.some(k => HUB_OF[k] === g)).slice(0, 4);
      if (lib.length) tip = `Passende Übungen aus der Bibliothek: ${lib.map(L => esc(L.name)).join(', ')}.`; btn = plan; }
  } else if (s === 'n') {
    why = 'Erst ein Training mit diesem Muskel. Ab dem zweiten kann der Trainer ihn einschätzen.';
  } else if (s === 'm') {
    why = o.pain ? `Du hast ${o.pain === 1 ? 'einmal' : o.pain + '-mal'} „Schmerzen“ angegeben, als du einen Satz gestrichen hast.` : `${o.plat.map(e => esc(e.name)).join(' und ')} seit 3 Trainings ohne Fortschritt.`;
    if (o.pain) {
      const pe = exs.find(e => e.role === 1 && st().workouts.some(w => w.person === p && new Date(w.ts) >= hubSince(14) && w.data.entries.some(en => en.exId === e.id && (en.gr || '') === e.gr && (en.rm || []).includes('schmerz')))) || exs[0];
      const lk = pe && hubSwapLocked(pe.id), sp = lk ? lk.step : pe && hubSwapStep(g, pe.id, true, pe.gr); if (sp) steps = [sp];
      tip = `Nimm bei ${pe ? esc(pe.name) : 'der Übung'} nächstes Mal eine Stufe weniger${sp ? ' oder tausch auf eine schonendere Variante' : ''}. Halten die Schmerzen an, lass das bitte ärztlich abklären.`;
    } else {
      const e = o.plat[0], lk = e && hubSwapLocked(e.id);
      if (lk) { steps = [lk.step]; tip = `Getauscht am ${new Date(lk.ts).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} Nächster Vorschlag nach ${HUB_WAIT} Trainings damit (noch ${HUB_WAIT - lk.n}).`; }
      else if (e && hubLowEffort(e.id, e.type, e.gr)) tip = `Geh bei ${esc(e.name)} in den letzten Sätzen bis „1“, dann steigert der Trainer wieder.`;
      else { const sp = e && hubSwapStep(g, e.id, false, e.gr); if (sp) { steps = [sp]; tip = 'Tausch die Übung gegen eine Variante derselben Bewegung. Der Muskel bekommt den gleichen Reiz, nur neu:'; }
        else { tip = 'Erst mehr aus dem Limit holen (Ziel: Bewertung „1“), sonst die Übung wechseln, damit der Muskel einen neuen Reiz bekommt.'; btn = plan; } }
    }
  } else if (s === 'y') {
    const miss = Math.ceil(hubMin() - o.week);
    why = `Nur ${fmtSet(o.week)} ${o.week === 1 ? 'Satz' : 'Sätze'} pro Woche. Unter ${hubMin()} fehlt oft der Reiz zum Wachsen.`;
    steps = hubFill(g, miss);
    tip = `Noch ${miss} ${miss === 1 ? 'Satz' : 'Sätze'} pro Woche bis zum Minimum. ` + (steps.length ? fillTxt(steps) : `Am besten an einem zweiten Trainingstag, pro Training höchstens ${hubCap(g)} harte Sätze für diesen Muskel.`);
    if (!steps.length) btn = plan;
  } else why = `${fmtSet(o.week)} Sätze pro Woche, kein Stillstand.`;
  if (o.labels && o.labels.length && s !== 'm' && s !== 'g') why = o.labels.includes('PLAN') ? `${fmtSet(o.week)} Sätze pro Woche gemacht, dein Plan gibt ${fmtSet(o.plan)}. Ziel ${goal}.` : `${fmtSet(o.week)} Sätze pro Woche gemacht, dein Plan gibt ${fmtSet(o.plan)}.`;
  // 3.10: zwei Balken knapp untereinander, oben Gemacht, unten Plan, die Ziel-Linie geht durch beide
  const pcol = !o.hasPlan ? '#8a8a92' : o.labels.includes('PLAN') ? HUB_C.y : HUB_C.c;
  const mx = Math.max(goal, o.week, o.plan || 0), w = v => Math.min(100, v / mx * 100), mn = hubMin();
  const bar = `<div class="bx glass"><span class="eyebrow">Sätze pro Woche</span><div class="vbr"><span>Gemacht</span><b>${fmtSet(o.week)}</b></div><div class="vb2"><div class="vb"><i style="width:${w(o.week)}%;background:${col}"></i></div><div class="vb"><i style="width:${w(o.plan || 0)}%;background:${pcol}"></i></div><u style="left:${w(goal)}%"></u></div><div class="vbr"><span>Plan</span><b>${o.hasPlan ? fmtSet(o.plan) : 'keine Übung'}</b></div><div class="vbl"><span>0</span><span style="position:absolute;left:${w(mn)}%;transform:translateX(-50%)">${mn} Min.</span>${w(goal) > 92 ? `<span style="margin-left:auto">${goal} Ziel</span>` : `<span style="position:absolute;left:${w(goal)}%;transform:translateX(-50%)">${goal} Ziel</span>`}${mx > goal && w(goal) < 80 ? `<span style="margin-left:auto">${fmtSet(mx)}</span>` : ''}</div></div>`;
  // Vorschläge als Slides: Plan, Rat, Hinweis. Ein Slide über die volle Breite, Wischen rastet mittig ein.
  const slides = [];
  if (o.planSteps && o.planSteps.length) { const cut = o.planSteps.some(x => x.cut);
    slides.push({ h: cut ? 'Plan · zu viel' : 'Plan · zu wenig', t: cut ? `Dein Plan gibt ${esc(g)} ${fmtSet(o.plan)} Sätze pro Woche${o.maxD > hubCap(g) + 1e-9 ? `, an einem Tag ${fmtSet(o.maxD)} (max. ${hubCap(g)})` : ''}, das Ziel ist ${goal}. Mehr bringt hier keinen Zuwachs, kostet aber Erholung.` : `Dein Plan gibt ${esc(g)} ${fmtSet(o.plan)} Sätze pro Woche, das Ziel ist ${goal}.${o.planSteps.some(x => x.wait) ? ' Kommt nach der Erholung.' : ''}`, steps: o.planSteps }); }
  if (s === 'm' && (tip || steps.length)) slides.push({ h: o.pain ? 'Rat · Schmerzen' : 'Rat · Stillstand', t: tip, steps: steps.map(x => ({ ...x })) });
  if (o.labels && o.labels.includes('HINWEIS')) slides.push({ h: 'Hinweis', t: 'Dein Plan passt. In den letzten 14 Tagen fehlte ein Training mit diesem Muskel. Am Plan ändert sich nichts.', steps: [] });
  if (!slides.length && tip && s !== 'm') slides.push({ h: 'Vorschlag', t: tip, steps, btn });
  const fr = hubFrozen(g);
  if (fr) slides.splice(0, slides.length, { h: 'Vorschlag', t: `Vorschlag ${fr.steps.every(x => x.done) ? 'übernommen' : 'begonnen'} am ${new Date(fr.ts).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}. Nächster Vorschlag nach ${HUB_WAIT} Trainings mit diesem Muskel (noch ${HUB_WAIT - fr.n}).`, steps: fr.steps });
  HUB_STEPS = []; slides.forEach(sl => { sl.off = HUB_STEPS.length; sl.steps.forEach(x => { x.hub = { g }; HUB_STEPS.push(x); }); });
  const N = slides.length, arr = (i) => `${i ? ICON.left : ''}${i + 1}/${N}${i < N - 1 ? ICON.right : ''}`;
  const slideHtml = slides.map((sl, i) => `<div class="bx glass sl1"><div class="sldk"><span class="eyebrow">${sl.h}</span>${N > 1 ? `<span class="sldn">${arr(i)}</span>` : ''}</div><span>${sl.t}</span>${sl.steps.length ? `<div class="hsteps">${hubStepRows(sl.steps, sl.off)}</div>` : ''}${sl.btn ? `<div class="btnrow">${sl.btn}</div>` : ''}</div>`).join('');
  sheet(`<div class="rowbetween"><span class="eyebrow">Dein Trainer</span>${hubX}</div>
    <div class="hs"><div class="mini"><div>${hubFig(view, g)}</div><div style="display:flex;flex-direction:column;gap:6px"><h2 style="margin:0">${esc(g)}</h2>${hubPill(s)}<span>${why}</span></div></div>
    ${s === 'g' && !o.week && !o.hasPlan ? '' : bar}
    ${N ? `<div class="sld"><span class="eyebrow">Vorschläge</span><div class="sldr" id="sldr">${slideHtml}</div>${N > 1 ? `<div class="sldd">${slides.map((x, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}</div>` : ''}
    ${rows ? `<div class="bx glass"><span class="eyebrow">Übungen · Kraft 8 Wochen</span>${rows}</div>` : ''}</div>`);
  const r = $('#sldr'); if (r && N > 1) r.addEventListener('scroll', () => { const k = Math.round(r.scrollLeft / Math.max(1, r.clientWidth)); document.querySelectorAll('.sldd i').forEach((d, i) => d.classList.toggle('on', i === k)); }, { passive: true });
}
function gauge(v, w) {
  const cx = 80, cy = 78, r = 62, P = t => [cx + r * Math.cos(Math.PI * (1 - t)), cy - r * Math.sin(Math.PI * (1 - t))];
  const arc = (a, b, c) => { const [x1, y1] = P(a), [x2, y2] = P(b); return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)}A${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" stroke="${c}" stroke-width="11" fill="none"/>`; };
  const t = v / 100, nx = cx + (r - 20) * Math.cos(Math.PI * (1 - t)), ny = cy - (r - 20) * Math.sin(Math.PI * (1 - t));
  return `<svg viewBox="0 0 160 92" width="${w}" aria-hidden="true">${arc(0, 0.328, AKKU_C[2])}${arc(0.338, 0.661, AKKU_C[1])}${arc(0.671, 1, AKKU_C[0])}<line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="6" fill="#fff"/></svg>`;
}
// 3.9.8: Was tun? Je Signal ein konkreter, verständlicher Rat (nur Rat an dich, der Trainer ändert dadurch nichts automatisch)
const hubTop = (list, f) => { const c = new Map(); list.forEach(x => c.set(f(x), (c.get(f(x)) || 0) + 1)); return [...c.entries()].sort((x, y) => y[1] - x[1]).map(x => x[0]); };
function sigTip(a, k) {
  const sv = a.said.filter(x => x.r === 'erschoepft'), sp = a.said.filter(x => x.r === 'schmerz');
  if (k === 'perf') { const w = a.perf.slice().sort((x, y) => x.ch - y.ch)[0];
    return a.sc.perf >= 0.33 ? `Du schaffst gerade weniger als sonst${w ? `, am deutlichsten bei ${w.name}` : ''}. Steigere in den nächsten Trainings nicht, sondern halte die Gewichte. Achte auf Schlaf und genug Essen.` : a.perf.length ? 'Du bist so stark wie in den Wochen davor oder stärker. Nichts zu tun.' : ''; }
  if (k === 'lim') return a.sc.lim >= 0.33 ? 'Mehr Sätze als sonst gingen bis ans Limit. Hör in den nächsten Trainings eine Wiederholung früher auf, dann erholst du dich schneller.' : 'Du gehst nicht öfter ans Limit als sonst. Nichts zu tun.';
  if (k === 'drop') { const n = hubTop(a.drop, x => x.en.name)[0];
    return a.drop.length ? `Im letzten Satz hast du die Spanne nicht mehr geschafft${n ? `, vor allem bei ${n}` : ''}. Mach vor dem letzten Satz 30 Sekunden länger Pause. Bricht es wieder ein, nimm im letzten Satz eine Stufe weniger.` : 'Kein Satz ist eingebrochen. Nichts zu tun.'; }
  if (k === 'said') { const t = [];
    if (sv.length) t.push(`Erschöpft: Bei ${hubTop(sv, x => x.en.name).slice(0, 2).join(' und ')} war früher Schluss. Mach dort erst mal nicht mehr Sätze als jetzt. Häuft sich das, hilft eine leichtere Woche.`);
    if (sp.length) t.push(`Schmerzen: Bei ${hubTop(sp, x => x.en.name).slice(0, 2).join(' und ')}. Nimm dort weniger Gewicht oder tausch die Übung. Bleibt der Schmerz, lass ihn ärztlich abklären.`);
    return t.join('<br><br>') || 'Du hast keinen Satz wegen Erschöpfung oder Schmerzen gestrichen. Nichts zu tun.'; }
  return '';
}
// 3.11: Popup Cardio: Minuten je Gerät der letzten 7 Tage und was der Plan liefert
function hubCa() {
  const H = hubData(), c = H.cardio || { done: cardioWeek(), plan: cardioPlan().week }, w = c.done, left = Math.max(0, CARDIO_GOAL - w.n);
  const rows = Object.values(w.by).sort((a, b) => b.m - a.m).map(o => `<div class="prow"><b>${esc(o.name)}</b><span class="mono">${o.m} Min.</span></div>`).join('');
  sheet(`<div class="rowbetween"><span class="eyebrow">Dein Trainer · Cardio</span>${hubX}</div>
    <h2 style="margin:0">${w.n} von ${CARDIO_GOAL} Min.</h2><span class="small muted">${left ? `Noch ${left} Min. bis zum Wochenziel · letzte 7 Tage` : 'Wochenziel erreicht · letzte 7 Tage'}</span>
    <div class="cabar" aria-hidden="true"><i style="width:${Math.min(100, Math.round(w.n / CARDIO_GOAL * 100))}%"></i></div>
    <div>${rows || '<span class="small muted">Noch kein Cardio in den letzten 7 Tagen.</span>'}</div>
    <span class="small muted">Dein Plan liefert etwa ${c.plan} Min. pro Woche. 150 Minuten lockeres bis mittleres Cardio pro Woche sind die Empfehlung für Ausdauer und Gesundheit.</span>`);
}
function hubErm() {
  const a = hubData().akku; if (!a) return;
  const t = (k, key, v, s) => `<button type="button" class="glass sgk" data-act="hub-sig" data-v="${key}"><span class="k"><i style="background:${sigCol(a.sc[key])}"></i>${k}</span><b>${v}</b><span class="s">${s}</span><span class="chev">›</span></button>`;
  const pct = x => `${x > 0.004 ? '+' : x < -0.004 ? '−' : '±'}${Math.abs(Math.round(x * 100))} %`;
  const sv = a.said.filter(x => x.r === 'erschoepft').length, sp = a.said.filter(x => x.r === 'schmerz').length;
  const bad = ['perf', 'lim', 'drop', 'said'].filter(k => a.sc[k] >= 0.33).sort((x, y) => a.sc[y] - a.sc[x]);
  const head = a.akku > 66.6 ? 'Du bist gut erholt. Trainier weiter wie geplant.' : a.akku > 33.3 ? 'Du bist etwas müde. Steigere diese Woche nicht und mach keine zusätzlichen Sätze.' : 'Du brauchst Erholung. Trainier eine Woche leichter (Deload): gleiche Übungen, etwa halb so viele Sätze und etwas weniger Gewicht.';
  const tip = head + (bad.length ? `<br><br>${sigTip(a, bad[0])}` : '');
  sheet(`<div class="rowbetween"><span class="eyebrow">Dein Trainer · Erholung</span>${hubX}</div>
    <div class="hs"><div style="display:flex;flex-direction:column;align-items:center;gap:4px">${gauge(a.tired, 220)}<span class="eyebrow">Ermüdung ${a.tired} % · Akku ${a.akku} %</span><h2 style="margin:0">${akkuWord(a.akku)}</h2><span class="small muted" style="text-align:center">Letzte 2 Wochen verglichen mit deinen 6 Wochen davor</span></div>
    <div class="sg">${t('Leistung', 'perf', a.perf.length ? pct(a.pAvg) : '–', a.perf.length ? `bei ${a.perf.length} ${a.perf.length === 1 ? 'Übung' : 'Übungen'}` : 'noch kein Vergleich')}${t('Limit', 'lim', `${a.limSets.length} von ${a.fr}`, `Sätzen am Limit, sonst ${Math.round(a.normal * 100)}\u00a0%`)}${t('Eingebrochen', 'drop', a.drop.length ? `${a.drop.length} ${a.drop.length === 1 ? 'Satz' : 'Sätze'}` : 'keine', 'letzter Satz unter der Spanne')}${t('Angaben', 'said', a.said.length ? `${a.said.length} ${a.said.length === 1 ? 'Satz' : 'Sätze'}` : 'keine', a.said.length ? `${sv}× erschöpft · ${sp}× Schmerzen` : 'gestrichen wegen Erschöpfung oder Schmerzen')}</div>
    <span class="why">Tippe auf ein Signal, um die Übungen und Sätze dahinter zu sehen.</span></div>`);
}
function hubSig(k) {
  const a = hubData().akku; if (!a) return;
  const p = cfg.me, back = `<button type="button" class="iconbtn" data-act="hub-erm" aria-label="Zurück" style="width:38px;height:38px">${ICON.left}</button>`;
  const dayHead = w => `<span class="d">${esc(new Date(w.ts).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }))} · ${esc(dl(w.data.day, p))}</span>`;
  const setTxt = (en, js) => js.map(j => { const s = en.sets[j]; return en.type === 'kg' ? `${fmtN(toU(num(s.w), unitAll()))} ${unitAll()} × ${int(s.r)}` : `${int(s.r)}${en.type === 'time' ? ' s' : ' Wdh.'}`; }).join(', ');
  const satz = js => `Satz ${js.map(j => j + 1).join(js.length > 2 ? ', ' : ' und ').replace(/, (\d+)$/, ' und $1')}`;
  const group = list => { const byW = new Map(); list.forEach(x => { const m = byW.get(x.w.id) || { w: x.w, ens: new Map() }; const e = m.ens.get(x.en.exId) || { en: x.en, js: [], extra: x.r }; if (x.j != null) e.js.push(x.j); m.ens.set(x.en.exId, e); byW.set(x.w.id, m); });
    return [...byW.values()].reverse().map(m => dayHead(m.w) + [...m.ens.values()].map(e => `<div class="r"><span>${esc(e.en.name)}<small>${e.js.length ? satz(e.js) : REM_WHY[e.extra] || ''}</small></span><span class="w">${e.js.length ? setTxt(e.en, e.js) : ''}</span></div>`).join('')).join(''); };
  const box = (h, inner) => inner ? `<span class="eyebrow">${h}</span><div class="bx glass sl">${inner}</div>` : '';
  let title = '', sub = '', body = '';
  if (k === 'lim') { title = `${a.limSets.length} von ${a.fr} Sätzen am Limit`; sub = `Das sind ${Math.round(a.share * 100)} % deiner bewerteten Sätze der letzten 2 Wochen. Sonst sind es bei dir ${Math.round(a.normal * 100)} %.`; body = box('Sätze am Limit', group(a.limSets)); }
  else if (k === 'drop') { title = a.drop.length ? `${a.drop.length} ${a.drop.length === 1 ? 'Satz' : 'Sätze'} eingebrochen` : 'Nichts eingebrochen'; sub = 'Im letzten Satz einer Übung weniger Wiederholungen geschafft, als die Spanne vorgibt.'; body = box('Eingebrochene Sätze', group(a.drop)); }
  else if (k === 'said') { const sv = a.said.filter(x => x.r === 'erschoepft'), sp = a.said.filter(x => x.r === 'schmerz');
    title = a.said.length ? 'Gestrichene Sätze' : 'Keine Angaben'; sub = 'Sätze, die du mit „− Satz“ wegen Erschöpfung oder Schmerzen gestrichen hast. Notizen zählen nicht.';
    body = box(`Erschöpft · ${sv.length}×`, group(sv.map(x => ({ ...x, j: null })))) + box(`Schmerzen · ${sp.length}×`, group(sp.map(x => ({ ...x, j: null })))); }
  else { title = a.perf.length ? `Leistung ${a.pAvg > 0 ? '+' : a.pAvg < 0 ? '−' : '±'}${Math.abs(Math.round(a.pAvg * 100))} %` : 'Noch kein Vergleich'; sub = 'Deine geschätzte Kraft aus Gewicht und Wiederholungen, letzte 2 Wochen gegen die 6 Wochen davor.';
    body = box('Je Übung', a.perf.slice().sort((x, y) => x.ch - y.ch).map(x => `<div class="r"><span>${esc(x.name)}</span><span class="w" style="color:${x.ch < -0.02 ? AKKU_C[0] : 'inherit'}">${x.ch > 0.004 ? '+' : x.ch < -0.004 ? '−' : '±'}${Math.abs(Math.round(x.ch * 100))} %</span></div>`).join('')); }
  const tip = sigTip(a, k);
  sheet(`<div class="rowbetween">${back}<span class="eyebrow">Erholung · ${{ perf: 'Leistung', lim: 'Limit', drop: 'Eingebrochen', said: 'Angaben' }[k]}</span>${hubX}</div>
    <div class="hs"><div style="display:flex;flex-direction:column;gap:4px"><h2 style="margin:0">${title}</h2><span class="small muted">${sub}</span></div>
    ${body}</div>`);
}

/* Zoom direkt in der Figur: 2 Finger zoomen, vergrößert mit 1 Finger verschieben, bei 1× scrollt die Seite normal.
   Ganz herausgezoomt sitzt die Figur wieder in der Mitte. Gilt für den Hub und die Muskeln in den Übungskarten. */
const ZS = new WeakMap();
let zsTouchAt = 0;
function zsState(stage) { let z = ZS.get(stage); if (!z) { z = { sc: 1, tx: 0, ty: 0, g: null }; ZS.set(stage, z); } return z; }
function zsDraw(stage, sc, tx, ty) {
  const sr = stage.getBoundingClientRect();
  stage.querySelectorAll('svg[data-vb]').forEach(svg => {
    let [vx, vy, vw, vh] = svg.dataset.vb.split(' ').map(Number);
    const r = svg.getBoundingClientRect(), x0 = r.left - sr.left, y0 = r.top - sr.top, w = r.width || 1, h = r.height || 1;
    if (vw / vh < w / h) { const n = vh * w / h; vx -= (n - vw) / 2; vw = n; } else { const n = vw * h / w; vy -= (n - vh) / 2; vh = n; }
    const k = vw / w, f = v => Math.round(v * 100) / 100;
    svg.setAttribute('viewBox', `${f(vx + ((x0 - tx) / sc - x0) * k)} ${f(vy + ((y0 - ty) / sc - y0) * k)} ${f(vw / sc)} ${f(vh / sc)}`);
    svg.querySelectorAll('.ml').forEach(g => g.setAttribute('transform', `translate(${g.dataset.x},${g.dataset.y}) scale(${f(1 / sc)})`));
  });
}
function zsApply(stage) {
  const z = zsState(stage), W = stage.clientWidth, H = stage.clientHeight, MAX = +stage.dataset.max || 4;
  z.sc = Math.min(MAX, Math.max(1, z.sc)); z.tx = Math.min(0, Math.max(W * (1 - z.sc), z.tx)); z.ty = Math.min(0, Math.max(H * (1 - z.sc), z.ty));
  zsDraw(stage, z.sc, z.tx, z.ty);
  const on = z.sc > 1.001; if (stage.classList.contains('zoomed') !== on) stage.classList.toggle('zoomed', on);
  const pl = stage.querySelector('.zpl'), t = z.sc.toFixed(1).replace('.', ',') + '× · zurück';
  if (pl && pl.textContent !== t) pl.textContent = t;   // nur bei Änderung (Randlicht rechnet sonst bei jeder Bewegung neu)
}
function zsReset(stage) {
  const z = zsState(stage), f0 = { sc: z.sc, tx: z.tx, ty: z.ty }; z.sc = 1; z.tx = z.ty = 0;
  const t0 = performance.now(), step = n => {
    const p = Math.min(1, (n - t0) / 220), e = 1 - Math.pow(1 - p, 3);
    if (p < 1 && !z.g) { zsDraw(stage, f0.sc + (1 - f0.sc) * e, f0.tx * (1 - e), f0.ty * (1 - e)); requestAnimationFrame(step); } else if (!z.g) zsApply(stage);
  };
  requestAnimationFrame(step);
}
function zsTap(stage, x, y) {
  const el = document.elementFromPoint(x, y), m = el && el.closest && el.closest('[data-m]');
  if (stage.dataset.tap === 'hub' && m && HUB_OF[m.dataset.m]) hubMus(HUB_OF[m.dataset.m]);
}
const zsLoc = (stage, t) => { const r = stage.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top }; };
document.addEventListener('touchstart', e => {
  const stage = e.target.closest && e.target.closest('.zs'); if (!stage) return;
  zsTouchAt = Date.now();
  if (e.target.closest('[data-zreset]')) return;
  const z = zsState(stage);
  if (e.touches.length >= 2) {
    e.preventDefault(); const a = zsLoc(stage, e.touches[0]), b = zsLoc(stage, e.touches[1]);
    z.g = { pinch: true, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, s: z.sc, tx: z.tx, ty: z.ty }; return;
  }
  const p = zsLoc(stage, e.touches[0]);
  z.g = { pinch: false, x: p.x, y: p.y, tx: z.tx, ty: z.ty, t: Date.now(), moved: false, cx: e.touches[0].clientX, cy: e.touches[0].clientY, pan: z.sc > 1.001 };
  if (z.g.pan) e.preventDefault();
}, { passive: false });
document.addEventListener('touchmove', e => {
  const stage = e.target.closest && e.target.closest('.zs'); if (!stage) return;
  const z = zsState(stage), g = z.g; if (!g) return;
  if (g.pinch && e.touches.length >= 2) {
    e.preventDefault(); const a = zsLoc(stage, e.touches[0]), b = zsLoc(stage, e.touches[1]);
    const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, ns = Math.min(+stage.dataset.max || 4, Math.max(1, g.s * d / g.d));
    z.tx = mx - (g.mx - g.tx) * ns / g.s; z.ty = my - (g.my - g.ty) * ns / g.s; z.sc = ns; zsApply(stage);
  } else if (!g.pinch) {
    const p = zsLoc(stage, e.touches[0]), dx = p.x - g.x, dy = p.y - g.y;
    if (Math.abs(dx) + Math.abs(dy) > 8) g.moved = true;
    if (g.pan) { e.preventDefault(); z.tx = g.tx + dx; z.ty = g.ty + dy; zsApply(stage); }
  }
}, { passive: false });
const zsEnd = e => {
  const stage = e.target.closest && e.target.closest('.zs'); if (!stage) return;
  const z = zsState(stage), g = z.g; if (!g) return;
  if (g.pinch) { if (e.touches.length < 2) { if (z.sc < 1.08) zsReset(stage); z.g = null; } return; }
  if (e.type === 'touchend' && !g.moved && Date.now() - g.t < 400 && !e.target.closest('[data-zreset]')) { e.preventDefault(); zsTap(stage, g.cx, g.cy); }
  z.g = null;
};
document.addEventListener('touchend', zsEnd, { passive: false }); document.addEventListener('touchcancel', zsEnd);
// Mac/PC: Trackpad-Zoom (Strg + Scrollen), Ziehen mit der Maus, Klick auf einen Muskel
// Seiten-Zoom aus (Manu 20.12.): Zoomen und Verschieben nur in den eigenen Feldern (.zs Körper, Muskel-Editor, Spot-Editor: Bild/Text mit 2 Fingern skalieren).
// iOS ignoriert user-scalable=no → Gesten und Mehrfinger-Bewegungen außerhalb abfangen.
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', e => { if (e.touches.length > 1 && !(e.target.closest && e.target.closest('.zs, .zstage, .sp-stage'))) e.preventDefault(); }, { passive: false });
document.addEventListener('wheel', e => { if (e.ctrlKey && !(e.target.closest && e.target.closest('.zs, .zstage, .sp-stage'))) e.preventDefault(); }, { passive: false });
document.addEventListener('wheel', e => {
  const stage = e.target.closest && e.target.closest('.zs'); if (!stage) return;
  const z = zsState(stage); if (!e.ctrlKey && z.sc <= 1.001) return;
  e.preventDefault(); const p = zsLoc(stage, e);
  if (e.ctrlKey) { const ns = Math.min(+stage.dataset.max || 4, Math.max(1, z.sc * Math.exp(-e.deltaY * 0.01))); z.tx = p.x - (p.x - z.tx) * ns / z.sc; z.ty = p.y - (p.y - z.ty) * ns / z.sc; z.sc = ns; }
  else { z.tx -= e.deltaX; z.ty -= e.deltaY; }
  zsApply(stage);
}, { passive: false });
let zsMd = null;
document.addEventListener('mousedown', e => { if (Date.now() - zsTouchAt < 800) return; const stage = e.target.closest && e.target.closest('.zs'); if (!stage || e.target.closest('[data-zreset]')) return; const z = zsState(stage); zsMd = { stage, x: e.clientX, y: e.clientY, tx: z.tx, ty: z.ty, moved: false }; });
document.addEventListener('mousemove', e => { if (!zsMd) return; const z = zsState(zsMd.stage), dx = e.clientX - zsMd.x, dy = e.clientY - zsMd.y; if (Math.abs(dx) + Math.abs(dy) > 6) zsMd.moved = true; if (zsMd.moved && z.sc > 1.001) { z.tx = zsMd.tx + dx; z.ty = zsMd.ty + dy; zsApply(zsMd.stage); } });
document.addEventListener('mouseup', e => { if (!zsMd) return; const m = zsMd; zsMd = null; if (!m.moved && Date.now() - zsTouchAt > 800) zsTap(m.stage, e.clientX, e.clientY); });
document.addEventListener('click', e => { const r = e.target.closest && e.target.closest('[data-zreset]'); if (r) { e.stopPropagation(); zsReset(r.closest('.zs')); } }, true);

function progressCard() {
  const s = st(), me = cfg.me, ppl = [me, ...crewMates()];
  if (!hasCrew() && partner()) ppl.push(partner());
  const days = pdays(me); if (stDay !== 'all' && !days.includes(stDay)) stDay = 'all';
  const ids = (stDay === 'all' ? days : [stDay]).flatMap(d => s.plans[me][d].exercises.filter(x => !x.personal));
  // 3.11: andere Ziele sind nicht vergleichbar: keine Linie, in der Tabelle nur ein Hinweis (Design ST-31)
  const na = p => p !== me && aimOf(p) !== aimOf(me);
  const res = Object.fromEntries(ppl.map(p => [p, na(p) ? { pts: [], pct: null, n: 0 } : crewProgress(p, ids)]));
  const wcount = p => s.workouts.filter(w => w.person === p && !w.data.deload && +new Date(w.ts) >= Date.now() - 28 * 864e5 && (stDay === 'all' || w.data.day === stDay)).length;
  const series = ppl.map(p => ({ p, color: pColor(p), points: res[p].pts, lab: res[p].pts.length ? pillPct(res[p].pts[res[p].pts.length - 1].v) : '' }));
  const sel = new Set([...stSel].filter(p => ppl.includes(p))), rowsP = sel.size ? ppl.filter(p => sel.has(p)) : [me];
  const chips = `<div class="chips scroll daychips" role="group" aria-label="Trainingstag"><button type="button" class="pchip dchip" data-act="st-day" data-v="all" aria-pressed="${stDay === 'all'}">Gesamt</button>${days.map(d => `<button type="button" class="pchip dchip" data-act="st-day" data-v="${d}" aria-pressed="${stDay === d}"><i style="background:${TONE_HEX[DAY_TONE[d]]}"></i>${esc(dl(d))}</button>`).join('')}</div>`;
  const any = ppl.some(p => res[p].pts.length);
  return `<section class="card chart progcard"><div style="display:flex;flex-direction:column;gap:2px"><b>Fortschritt · 4 Wochen</b>${hasCrew() ? `<span class="progcrew">${ICON_CREW14}Nur deine Crew „${esc(CREW.name || 'Crew')}“</span>` : ppl.length > 1 ? `<span class="progcrew">Du und ${nm(ppl[1])}</span>` : ''}<span class="small muted">${stDay === 'all' ? 'Alle gemeinsamen Übungen' : `Gemeinsame Übungen an deinem Tag ${esc(dl(stDay))}`}</span></div>
    ${chips}
    ${any ? crewChart(series, sel, 'Fortschritt der Crew') + (ppl.length > 1 ? crewLegend(ppl, series, sel, 'st-sel') : '') : '<span class="small muted">Noch zu wenig Daten. Sobald eine gemeinsame Übung drei Trainings in den letzten 4 Wochen hat, seht ihr hier euren Fortschritt in Prozent.</span>'}
    ${any ? crewTable(['Fortschritt', 'Übungen', 'Einh.'], rowsP.map(p => (na(p) ? { p, na: `Ziel: ${AIM_NAME[aimOf(p)]} · nicht vergleichbar` } : { p, v: [fmtPct1(res[p].pct), String(res[p].n || '–'), String(wcount(p))] }))) : ''}
    <span class="small muted">Steigerung gegenüber den ersten zwei Einheiten im Zeitraum · ohne Deload. So vergleicht ihr fair, egal wie schwer oder stark jemand ist.</span></section>`;
}
/* ---------- 3.9.3: Crew-Vergleich bis 6 Personen (Verlauf je Gerät und Fortschritt auf Start) ----------
   Jede Person in ihrer Farbe (Du weiß), Endwerte als Pillen rechts, Legende zum Antippen (Mehrfachauswahl hebt Linien hervor),
   darunter eine schlichte Tabelle der gewählten Personen (ohne Auswahl nur du). Keine Plätze, kein Gewinner. */
const pColor = p => (p === cfg.me ? '#fff' : nameColor(p));
const pName = p => (p === cfg.me ? 'Du' : nm(p));
const fmtPct1 = v => (v == null ? '–' : `${v > 0.05 ? '+' : v < -0.05 ? '−' : '±'}${fmtN(Math.abs(Math.round(v * 10) / 10))} %`);
const pillPct = v => `${v > 0.5 ? '+' : v < -0.5 ? '−' : '±'}${Math.abs(Math.round(v))}%`;
function crewChart(series, sel, label) {
  const pts = series.flatMap(sr => sr.points);
  if (!pts.length) return '<div class="empty" style="padding:28px 0">Noch zu wenig Einheiten für einen Verlauf.</div>';
  const W = 340, H = 190, L = 30, R = 58, T = 10, B = 26;
  let t0 = Math.min(...pts.map(p => p.t)), t1 = Math.max(...pts.map(p => p.t)); if (t1 === t0) { t0 -= 864e5; t1 += 864e5; }
  let v0 = Math.min(...pts.map(p => p.v)), v1 = Math.max(...pts.map(p => p.v)); if (v1 - v0 < 1) { v0 -= 1; v1 += 1; }
  const X = t => L + (t - t0) / (t1 - t0) * (W - L - R), Y = v => T + (1 - (v - v0) / (v1 - v0)) * (H - T - B);
  const raw = (v1 - v0) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), stp = [1, 2, 2.5, 5, 10].map(f => f * mag).find(x => x >= raw);
  let g = '';
  for (let v = Math.ceil(v0 / stp) * stp; v <= v1 + 1e-9; v += stp) g += `<line x1="${L}" x2="${W - R + 4}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="rgba(255,255,255,${Math.abs(v) < 1e-9 ? .3 : .12})" stroke-width="1"/><text x="${L - 6}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end" style="font-size:10.5px">${fmtN(Math.round(v * 10) / 10).replace('-', '−')}</text>`;
  const dlb = t => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  for (let k = 0; k < 4; k++) { const t = t0 + (t1 - t0) * k / 3; g += `<line x1="${X(t).toFixed(1)}" x2="${X(t).toFixed(1)}" y1="${H - B}" y2="${H - B + 4}" stroke="rgba(255,255,255,.3)"/><text x="${X(t).toFixed(1)}" y="${H - 6}" text-anchor="middle">${dlb(t)}</text>`; }
  const on = sr => !sel.size || sel.has(sr.p);
  const order = [...series.filter(sr => !on(sr)), ...series.filter(sr => on(sr) && sr.p !== cfg.me), ...series.filter(sr => on(sr) && sr.p === cfg.me)];
  order.forEach(sr => { if (!sr.points.length) return; const dim = !on(sr); g += `<g opacity="${dim ? .2 : 1}"><polyline fill="none" stroke="${sr.color}" stroke-width="${sel.size && !dim ? 2.6 : sr.p === cfg.me ? 2.2 : 1.8}" stroke-linejoin="round" stroke-linecap="round" points="${sr.points.map(p => X(p.t).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ')}"/>${sr.points.map(p => `<circle cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="2.8" fill="${sr.color}"/>`).join('')}</g>`; });
  // Endwerte als Pillen rechts, gegen Überlappung verschoben
  const ends = series.filter(sr => sr.points.length).map(sr => ({ sr, y: Y(sr.points[sr.points.length - 1].v) })).sort((a, b) => a.y - b.y);
  ends.forEach(e => { e.y = Math.max(T + 7, Math.min(H - B - 7, e.y)); });
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;
  for (let i = ends.length - 1; i >= 0; i--) { const lim = i === ends.length - 1 ? H - B - 7 : ends[i + 1].y - 15; if (ends[i].y > lim) ends[i].y = lim; }
  ends.forEach(e => { const pw = /%$/.test(e.sr.lab) ? 36 : 46; g += `<g opacity="${on(e.sr) ? 1 : .2}"><rect x="${W - R + 10}" y="${(e.y - 7).toFixed(1)}" width="${pw}" height="14" rx="7" fill="${e.sr.color}"/><text x="${W - R + 10 + pw / 2}" y="${(e.y + 3.4).toFixed(1)}" text-anchor="middle" style="fill:#000;font-weight:700;font-size:9.5px;text-transform:none;letter-spacing:0">${esc(e.sr.lab)}</text></g>`; });
  return `<svg class="cchart" viewBox="0 0 ${W} ${H}" style="overflow:visible" role="img" aria-label="${esc(label)}">${g}</svg>`;
}
const crewLegend = (people, series, sel, act, extra = '') => `<div class="cleg" role="group" aria-label="Personen hervorheben">${people.map(p => { const has = series.some(sr => sr.p === p && sr.points.length); return `<button type="button" class="${has ? '' : 'nodata'}" data-act="${act}" data-p="${esc(p)}" aria-pressed="${sel.has(p)}" style="--pc:${pColor(p)}"><i></i>${esc(pName(p))}</button>`; }).join('')}${extra}</div>`;
function crewTable(cols, rows) {
  return `<div class="ctab" style="--cols:${cols.length}"><div class="cth"><span></span>${cols.map(c => `<span>${c}</span>`).join('')}</div>${rows.map(r => r.na ? `<div class="ctr na"><span class="who">${avatar(r.p, 28)}<span class="whon"><b style="color:${nameColor(r.p)}">${esc(pName(r.p))}</b><small>${esc(r.na)}</small></span></span></div>` : `<div class="ctr"><span class="who">${avatar(r.p, 28)}<b style="color:${r.p === cfg.me ? 'var(--fg)' : nameColor(r.p)}">${esc(pName(r.p))}</b></span>${r.v.map(v => `<span class="${v === '–' ? 'muted' : ''}">${v}</span>`).join('')}</div>`).join('')}</div>`;
}
// Vergleich auf der Übungsseite: Crew und gewählte Freunde (mit Freigabe), höchstens 6 Personen, gemerkt
let vlSel = new Set(), vlGear = {}, vlGrip = {};   // 3.12: dazu der Griff
const VL_MAX = 6;
// Auswahl gemerkt (vl.cmp: andere Personen); Standard ist die Crew. Du bist immer dabei.
function vlCands() { const c = hasCrew() ? crewMates() : PEOPLE.filter(p => p !== cfg.me).slice(0, 1); return [...c, ...friendsList().filter(p => !c.includes(p))]; }
function vlPeople() {
  const cand = vlCands(), saved = LS.get('vl.cmp', null);
  const others = (saved ? saved.filter(p => cand.includes(p)) : cand.filter(p => !friendsList().includes(p) || crewMates().includes(p)));
  return [cfg.me, ...others.slice(0, VL_MAX - 1)];
}
let vlLastG = '';
// Gerät und Griff, die der Verlauf gerade zeigt
function vlSelOf(id) {
  const s = st(), me = cfg.me, L = libGet(id), info = s.exInfo[id], own = [planOf(me, 'mine'), planOf(me)], find = ps => ps.flatMap(pl => PD(pl).map(d => pl[d].exercises.find(x => x.id === id && (!vlGrip[id] || gripOf(x) === vlGrip[id])) || pl[d].exercises.find(x => x.id === id))).find(Boolean);
  const ownDef = find(own), def = ownDef || find(vlPeople().map(p => planOf(p)));
  const type0 = (def && def.type) || (L && L.type) || (info && info.type) || 'kg', name = (L && L.name) || (def && def.name) || (info && info.name) || '', kg = type0 === 'kg';
  const hs = s.hist[me][id] || [], most = k => { const c = {}; hs.forEach(h => { if (h[k]) c[h[k]] = (c[h[k]] || 0) + 1; }); return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || ''; };
  const X = { ...(def || (L ? libX(L) : { id, type: type0 })), type: type0 };
  const used = kg ? [...new Set(vlPeople().flatMap(p => (s.hist[p][id] || []).filter(h => h.type === 'kg' && !h.deload && h.g).map(h => h.g)))] : [];
  const myG = kg ? myGear(vlGrip[id] ? { ...X, grip: vlGrip[id], mg: '' } : X) : '', glist = kg ? [...new Set([myG, ...used].filter(Boolean))].sort((a, b) => GEAR_KEYS.indexOf(a) - GEAR_KEYS.indexOf(b)) : [];
  const g = kg ? (glist.includes(vlGear[id]) ? vlGear[id] : myG || glist[0] || '') : '';
  const grips = gripsOf(X, g), gr = grips.length ? gripFix(X, vlGrip[id] || (ownDef ? gripOf(ownDef) : most('gr')) || gripOf(X), g) : '';
  return { L, def, type0, name, g, gr, glist, grips, one: kg && L && gearsOf(L).length === 1, tk: DAY_TONE[exerciseDay(id)] || 'y' };
}
const ssMark = (o, day) => (o && o.ss && libGet(o.ss.w) ? `<span class="ssm" style="--ssc:${TONE_HEX[DAY_TONE[day]] || '#fff'}">${ICON_LINK}Supersatz mit ${esc(libGet(o.ss.w).name)}</span>` : '');
/* 3.12: „Griff korrigieren“: gewählte Trainings einem anderen Griff zuordnen. Die Einträge selbst bleiben, es kommt nur ein Ereignis dazu (grip_fix). */
let GK = null;
function gkOpen(id) {
  const V = vlSelOf(id), list = (st().hist[cfg.me][id] || []).filter(h => h.gr === V.gr && (!V.g || h.g === V.g)).slice().reverse();
  const inP = k => PD(planOf(cfg.me, k)).some(d => planOf(cfg.me, k)[d].exercises.some(x => x.id === id && gripOf(x) === V.gr)), crew = hasCrew() && inP('crew');
  GK = { id, V, from: V.gr, opts: V.grips.filter(k => k !== V.gr), to: V.grips.find(k => k !== V.gr), list, sel: new Set(list.map(h => h.wid)), plan: false, who: 'me', crew, kinds: ['crew', 'mine'].filter(inP) };
  gkDraw();
}
function gkDraw() {
  const o = GK, old = $('#gk-list'), top = old ? old.scrollTop : 0, n = o.sel.size, N = o.list.length, V = o.V;
  const bx = k => `<span class="gkb${k ? ' y' : ''}">${k === 2 ? '<i></i>' : k ? ICON.check : ''}</span>`, st3 = (a, b) => (a === b && b ? 1 : a ? 2 : 0);
  const ms = []; o.list.forEach(h => { const m = h.ts.slice(0, 7); (ms.find(z => z[0] === m) || (ms.push([m, []]), ms[ms.length - 1]))[1].push(h); });
  const mName = m => { const d = new Date(m + '-15T12:00'); return d.toLocaleDateString('de-DE', { month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }); };
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><div class="sheet gksheet tone-${V.tk}" role="dialog" aria-modal="true" aria-label="Griff korrigieren"><div class="rowbetween"><span class="eyebrow">${esc(V.name)} · ${gripLabel(o.from)}</span><button type="button" class="iconbtn" data-act="mclose" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button></div><h2>Griff korrigieren</h2>
    <div class="trdd"><b>Richtig war</b>${ddBtn(GRIPS[o.to], 'id="gk-dd" data-act="gk-dd"')}</div>
    ${o.kinds.length ? `<label class="ddsw gkp"><span>In Plan übernehmen</span><span class="tgl tone"><input type="checkbox" role="switch" data-chg="gk-plan" ${o.plan ? 'checked' : ''}><i aria-hidden="true"></i></span></label>${o.plan && o.crew ? swWho2(o.who).replace(/ddl-who/g, 'gk-who') : ''}` : ''}
    <button type="button" class="gkrow" data-act="gk-all" aria-pressed="${n === N}">${bx(st3(n, N))}<b>Alle Einheiten</b><span class="small muted">${n} von ${N}</span></button>
    <div class="gklist" id="gk-list">${ms.map(([m, hs]) => { const c = hs.filter(h => o.sel.has(h.wid)).length; return `<div class="gkm glass"><button type="button" class="gkrow" data-act="gk-m" data-m="${m}" aria-pressed="${c === hs.length}">${bx(st3(c, hs.length))}<b>${mName(m)}</b><span class="small muted">${hs.length} ${hs.length === 1 ? 'Einheit' : 'Einheiten'}</span></button>${hs.map(h => `<button type="button" class="gkrow" data-act="gk-w" data-w="${esc(h.wid)}" aria-pressed="${o.sel.has(h.wid)}">${bx(o.sel.has(h.wid) ? 1 : 0)}<b>${new Date(h.ts).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })}</b><span class="small muted">${fmtSets(h.type, h.sets)}</span></button>`).join('')}</div>`; }).join('')}</div>
    <button type="button" class="btn primary" data-act="gk-save" ${n ? '' : 'disabled'}>${!n ? 'Keine Einheit gewählt' : n === N && N > 1 ? `Alle ${N} Einheiten übernehmen` : `${n} ${n === 1 ? 'Einheit' : 'Einheiten'} übernehmen`}</button></div></div>`;
  const l = $('#gk-list'); if (l) l.scrollTop = top;
}
function gkMove(o, from, to, wids) {
  addEvent('grip_fix', { exId: o.id, from, to, wids }, `${o.V.name}: ${wids.length} ${wids.length === 1 ? 'Einheit' : 'Einheiten'} ${gripLabel(from)} → ${gripLabel(to)}`);
  if (o.plan) o.kinds.forEach(k => PD(planOf(cfg.me, k)).forEach(d => planGrip(k, d, o.id, from, to, k === 'crew' && o.crew ? o.who : 'crew')));
  vlGrip[o.id] = to; if (o.V.g) vlGear[o.id] = o.V.g; render();
}
function gkSave() {
  const o = GK, wids = [...o.sel]; if (!wids.length) return;
  GK = null; $('#modal').innerHTML = ''; gkMove(o, o.from, o.to, wids);
  undoToast(`${wids.length} ${wids.length === 1 ? 'Einheit' : 'Einheiten'} ${/griff$/.test(gripLabel(o.to)) ? 'zum ' + gripLabel(o.to) : `zu „${gripLabel(o.to)}“`}`, () => gkMove(o, o.to, o.from, wids));
}
let undoT = 0;
function undoToast(text, fn) {
  const z = $('#undo'); if (z) z.remove(); clearTimeout(undoT);
  const el = document.createElement('div'); el.id = 'undo'; el.setAttribute('role', 'status'); el.innerHTML = `<span>${esc(text)}</span><button type="button">Rückgängig</button>`;
  el.querySelector('button').addEventListener('click', e => { e.stopPropagation(); el.remove(); fn(); });
  document.body.append(el); undoT = setTimeout(() => el.remove(), 7000);
}
const vlAimSel = {};
function viewExercise(id) {
  { const to = libTarget(st().lib, id); if (to !== id && libGet(to)) { const mg = moveGrip(st().lib, id); if (mg) vlGrip[to] = mg; id = to; if (/^#uebung:/.test(location.hash)) history.replaceState(history.state, '', '#uebung:' + encodeURIComponent(to)); } }   // 3.12: alte Kennung → Übung mit Griff
  // 3.10: Ziel-Chips, sobald es Einheiten mit mehr als einem Ziel gibt (VL-14 bis VL-16). Vorauswahl = aktuelles Ziel.
  const ac = {}; (st().hist[cfg.me][id] || []).forEach(h => { if (!h.deload) ac[h.aim] = (ac[h.aim] || 0) + 1; });
  const aims = Object.keys(ac).sort((a, b) => (a === aimOf() ? -1 : b === aimOf() ? 1 : AIM_KEYS.indexOf(a) - AIM_KEYS.indexOf(b)));
  if (aims.length < 2) return viewExercise0(id, '');
  const sel = aims.includes(vlAimSel[id]) ? vlAimSel[id] : aims.includes(aimOf()) ? aimOf() : aims[0];
  const chips = `<div class="gchips${aims.length > 2 ? ' scroll' : ''}" role="group" aria-label="Ziel">${aims.map(k => `<button class="pchip" data-act="vl-aim" data-id="${esc(id)}" data-v="${k}" aria-pressed="${k === sel}">${AIM_ICON[k]}${AIM_NAME[k]}<span class="n">${ac[k]}</span></button>`).join('')}</div>`;
  VLAIM = sel;
  try { return viewExercise0(id, chips); } finally { VLAIM = ''; }
}
function viewExercise0(id, aimChips) {
  const s = st(), me = cfg.me, ppl = vlPeople();
  const L = libGet(id), info = s.exInfo[id];
  if (!info && !L) return '<div class="empty">Diese Übung gibt es nicht.</div>';
  const day = exerciseDay(id);
  const V = vlSelOf(id), { def, type0, name, gr } = V;
  // 3.11: Gewicht × Zeit hat einen eigenen Verlauf (Ziel Ausdauer)
  const ktH = type0 === 'kg' && (s.hist[me][id] || []).some(h => h.type === 'kt'), type = ktH && (VLAIM ? VLAIM === 'aus' : aimOf() === 'aus') ? 'kt' : type0;
  const cue = L ? L.cue : def && def.cue, video = (L && L.video) || (def && def.video);
  // Gerät: Auswahl je Übung, Standard ist mein Gerät, sonst das mit den meisten Einheiten
  const kg = type === 'kg';
  const g = kg ? V.g : '', key = [g, gr, ''].join('~');
  vlLastG = key;
  const sessionsOf = p => normalSessions(p, id, type, key);
  const absVal = h => type === 'tr' ? score('tr', h.sets) % 1000 : type === 'time' || type === 'kt' || type === 'ca' ? Math.max(...h.sets.map(x => int(x.r))) : kg ? r2(toU(workW(h.sets), unitAll())) : Math.max(...h.sets.map(x => int(x.r)));
  const absLabel = type === 'tr' ? 'Wiederholungen, bester Satz' : type === 'time' || type === 'kt' ? 'Längster Satz (Sek.)' : type === 'ca' ? 'Dauer (Min.)' : kg ? `Schwerster Satz (${unitAll()})` : 'Wiederholungen, bester Satz';
  const plx = kg && plateGear(g) ? { ...(def || { id, type }), gear: g } : null, plKg = plx ? baseW(plx) : 0;
  const plChip = !plx ? '' : usesEmpty(plx) && !plKg ? `<span class="bchip"><span class="bc">${ICON.gMa}</span><span class="t">Nur Scheiben gezählt</span></span>` : `<span class="bchip"><span class="bc">${gearIco(g)}</span><span class="t"><b>${fmtU(plKg)}</b> ${usesEmpty(plx) ? 'Leergewicht' : 'Stange'} bereits eingerechnet</span></span>`;
  const fort = exMode === 'fort';
  const prog = Object.fromEntries(ppl.map(p => [p, progress(p, id, exPeriod, type, key)]));
  const best = p => { const h = sessionsOf(p).filter(x => x.sets.length); if (!h.length) return null; return h.reduce((a, x) => score(x.type, x.sets) > score(a.type, a.sets) ? x : a); };
  const series = ppl.map(p => { const pts = fort ? (prog[p] ? prog[p].pts : []) : sessionsOf(p).filter(h => h.sets.length).map(h => ({ t: +new Date(h.ts), v: absVal(h) })); const last = pts[pts.length - 1];
    return { p, color: pColor(p), points: pts, lab: !last ? '' : fort ? pillPct(last.v) : fmtN(last.v) + (kg ? ' ' + unitAll() : '') }; });
  const sel = new Set([...vlSel].filter(p => ppl.includes(p)));
  const rowsP = sel.size ? ppl.filter(p => sel.has(p)) : [me];
  const units = p => sessionsOf(p).filter(h => h.sets.length && (!fort || !PERIODS[exPeriod][1] || +new Date(h.ts) >= Date.now() - PERIODS[exPeriod][1] * 864e5)).length;
  const tbl = crewTable(fort ? ['Fortschritt', 'Bestwert', 'Einh.'] : ['Bestwert', 'Einh.'], rowsP.map(p => { const b = best(p), bl = b ? metricLabel(b.type, b.sets) : '–', pr = prog[p];
    return { p, v: fort ? [pr && pr.pct != null ? fmtPct1(pr.pct) : '–', bl, String(units(p))] : [bl, String(units(p))] }; }));
  const friendsHere = friendsList().filter(f => !ppl.includes(f) && (s.hist[f] && (s.hist[f][id] || []).length));
  const plusFr = vlCands().length + 1 > ppl.length || friendsList().length ? `<button type="button" class="frbtn" data-act="vl-friends" data-id="${esc(id)}">+ Freunde</button>` : '';
  const basis = kg || type === 'bw' ? 'geschätzte Maximalkraft' : type === 'tr' ? 'Wdh. pro Minute' : type === 'kt' ? 'Gewicht und Zeit' : type === 'ca' ? 'Stufe und Minuten' : 'Sekunden';
  const sessLine = h => { const ft = feelText(h); return `<div class="v">${fmtSets(h.type, h.sets)}</div>${ft ? `<div class="small muted ftx"><svg width="18" height="11" viewBox="0 0 22 14" fill="none" aria-label="Noch im Tank"><rect x="1" y="1" width="17" height="12" rx="3" stroke="currentColor" stroke-width="1.8"/><rect x="19.2" y="4.5" width="1.8" height="5" rx=".9" fill="currentColor"/></svg>${esc(ft)}</div>` : ''}`; };
  // Liste wie die Tabelle: ohne Auswahl nur du, sonst die gewählten Personen
  const sessions = rowsP.flatMap(p => (s.hist[p][id] || []).filter(h => gOk(h, key) && (!VLAIM || h.aim === VLAIM))).sort((a, b) => b.ts.localeCompare(a.ts));
  return `<div style="display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;gap:8px;align-items:center">${day ? dayChip(day, me, 'lg') : '<span class="tag" style="margin:0">Archiv</span>'}<span class="mono muted small">${V.one ? GEAR_CHIP[g] : TYPE_LABEL[type]}${def ? ` · ${def.sets}×${type === 'kt' ? KT_RANGE.join('–') : `${aimEx(def).min}–${aimEx(def).max}`}${isTimed(type) || type === 'kt' ? ' s' : type === 'ca' ? ' Min.' : ''}` : ''}</span></div>
      <h1 style="margin:0;font-size:30px;font-weight:700;letter-spacing:-.02em;line-height:1.1">${esc(name)}</h1>
      <div class="howrow"><details class="how"><summary>Ausführung & Video</summary><div class="body">${cue ? `<p style="white-space:pre-line">${esc(cue)}</p>` : `<p class="small warn-t">Noch keine Ausführungshinweise hinterlegt.${L ? ` <button class="lnk" data-act="lib-open" data-id="${esc(L.id)}">In der Bibliothek ergänzen</button>` : ''}</p>`}
        <a class="vlink" href="${esc(videoUrl({ name, video }))}" target="_blank" rel="noopener">▶ ${video ? 'Video ansehen' : 'Shorts auf YouTube'}</a></div></details></div>
    </div>
    ${(() => { const ge = kg && g && !V.one ? ddFeld('Gerät', gearO(g), `data-act="vl-gear" data-id="${esc(id)}"`) : '', gf = V.grips.length ? ddFeld('Griff', GRIPS[gr], `data-act="vl-grip" data-id="${esc(id)}"`) : ''; return ge && gf ? `<div class="dd2">${ge}${gf}</div>` : ge || gf; })()}
    <div class="seg" role="group" aria-label="Ansicht"><button data-act="exmode" data-v="fort" aria-pressed="${fort}">Fortschritt</button><button data-act="exmode" data-v="abs" aria-pressed="${!fort}">Absolut</button></div>
    ${fort ? `<div class="chips" role="group" aria-label="Zeitraum">${Object.entries(PERIODS).map(([k, [l]]) => `<button class="pchip ${k === exPeriod ? 'tonep' : ''}" data-act="exper" data-v="${k}" aria-pressed="${k === exPeriod}">${l}</button>`).join('')}</div>` : ''}
    <section class="card chart"><b>${fort ? 'Fortschritt in %' : absLabel}</b>
      ${crewChart(series, sel, fort ? 'Fortschritt' : absLabel)}
      ${ppl.length > 1 || plusFr ? crewLegend(ppl, series, sel, 'vl-sel', plusFr) : ''}
      ${tbl}
      ${sel.size ? '<span class="small muted">Name antippen hebt die Linie hervor, nochmal tippen zeigt wieder alle.</span>' : ''}
      <span class="small muted">${fort ? `Gegenüber den ersten zwei Einheiten im Zeitraum · ${basis} · ohne Deload` : 'ohne Deload-Einheiten'}</span></section>
    ${L || def ? `<section class="card musc"><div class="rowbetween"><b>Muskeln</b>${L ? `<button class="lnk" data-act="lib-open" data-id="${esc(L.id)}">Bearbeiten</button>` : ''}</div>${musBlock({ ...(def || {}), id, name, muscles: (L && musFor(L, gr)) || def.muscles }, DAY_TONE[day] || 'y')}</section>` : ''}
    <div class="sec-title vlh"><h2>Alle Einheiten</h2>${V.grips.length > 1 && (s.hist[me][id] || []).some(h => gOk(h, key)) ? `<button type="button" class="lnk" data-act="gk-open" data-id="${esc(id)}">Griff korrigieren</button>` : ''}</div>
    ${plChip}${aimChips}
    <section class="card">${sessions.length ? sessions.map(h => `<div class="sess"><div class="top"><span class="who" style="color:var(--fg)">${h.person === me ? 'Du' : nm(h.person)}</span><span class="mono">${fmtDate(h.ts)}${h.deload ? ' · Deload' : ''}</span></div>${ssMark(h, h.day)}
      ${sessLine(h)}${h.note ? `<p class="quote muted">${esc(h.note)}</p>` : ''}</div>`).join('') : '<div class="empty">Noch nicht trainiert.</div>'}</section>`;
}
// Vergleichen mit: Crew und Freunde (mit Freigabe), bis zu 6 Personen, wird gemerkt
function vlFriendsSheet(id) {
  const s = st(), crew = [cfg.me, ...vlCands().filter(p => !friendsList().includes(p) || crewMates().includes(p))], fr = vlCands().filter(p => !crew.includes(p));
  const cur = new Set(vlPeople()), g = vlLastG || undefined;
  const row = p => { const pr = progress(p, id, exPeriod, undefined, g); return `<label class="vrow">${avatar(p, 40)}<span class="vt"><b>${esc(pName(p))}</b><span class="mono small muted">${pr && pr.pct != null ? fmtPct1(pr.pct) : 'zu wenig Daten'}</span></span><input type="checkbox" data-chg="vl-cmp" value="${esc(p)}" ${cur.has(p) ? 'checked' : ''} ${p === cfg.me ? 'disabled' : ''}><span class="cbx" aria-hidden="true">${ICON.check}</span></label>`; };
  const L = libGet(id);
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><div class="sheet vsheet" role="dialog" aria-modal="true" aria-label="Vergleichen mit">
    <h2>Vergleichen mit</h2>
    <p class="help" style="margin:0">${esc(L ? L.name : '')}${g ? esc(g.split('~').slice(0, 2).map((k, n) => (k ? ' · ' + (n ? gripLabel(k) : GEAR_CHIP[k]) : '')).join('')) : ''} · ${PERIODS[exPeriod][0]}. Bis zu ${VL_MAX} Personen gleichzeitig, jede in ihrer Farbe.</p>
    <div class="eyebrow">Crew</div><div class="vlist">${crew.map(row).join('')}</div>
    ${fr.length ? `<div class="eyebrow">Freunde · haben diese Übung trainiert</div><div class="vlist">${fr.filter(p => (s.hist[p][id] || []).length).map(row).join('') || '<span class="small muted">Noch keiner deiner Freunde.</span>'}</div>` : ''}
    <div class="rowbetween"><span class="mono small muted" id="vl-n">${cur.size} von ${VL_MAX} gewählt</span><button type="button" class="btn primary" data-act="mclose" style="width:auto;padding:0 28px">Fertig</button></div>
  </div></div>`;
}
function workoutNotes(w, en) {
  const ns = liveNotes().filter(n => n.workout_id === w.id && noteEx(n) === en.exId && (n.scope === 'crew' || n.user_id === cfg.me)).sort((a, b) => a.ts.localeCompare(b.ts));
  if (!ns.length) return en.note ? `<p class="quote muted">${esc(en.note)}</p>` : '';
  return ns.map(n => `<p class="quote muted" style="display:flex;gap:6px;align-items:baseline">${n.scope === 'private' ? ICON_LOCK14 : ICON_CREW14}<span>${esc(n.body)}</span></p>`).join('');
}
function viewWorkout(id) {
  const e = wById(id);
  if (!e) return '<div class="empty">Training nicht gefunden.</div>';
  const d = e.data, imp = improvements(e);
  return `<div style="display:flex;flex-direction:column;gap:8px"><span class="who">${avatar(e.person, 28)}${e.person === cfg.me ? 'Du' : nm(e.person)}</span>
      <h1 class="kurz" style="font-size:64px;color:${TONE_HEX[DAY_TONE[d.day]]}">${esc(wlabel(e))}</h1><div style="font-size:18px;font-weight:600">${esc(d.title)}</div>
      <div class="mono muted small">${fmtDate(e.ts)}, ${fmtTime(d.start)}–${fmtTime(d.end)} · ${duration(d.start, d.end)}${d.deload ? ' · Deload' : ''}</div>
      ${e.abort ? `<span class="chip" style="align-self:flex-start">Abgebrochen · ${e.abort.done} von ${e.abort.plan} Sätzen</span>` : wSkipped(e) ? `<span class="chip" style="align-self:flex-start">Abgeschlossen · ${wSkipped(e)} ${wSkipped(e) === 1 ? 'Satz' : 'Sätze'} ausgelassen</span>` : ''}
      ${(() => { const prs = imp.filter(i => i.pr), rest = imp.filter(i => !i.pr), col = TONE_HEX[DAY_TONE[d.day]];
        return (prs.length ? `<section class="card wrecs" style="border-color:${col}"><span class="wrecs-h" style="color:${col}">${ICON.trophy}${prs.length === 1 ? 'Rekord' : prs.length + ' Rekorde'}</span><ul class="rl">${prs.map(i => `<li><span class="rn">${esc(i.name)}</span>${i.labels.map(l => `<span class="rv" style="color:${col}">${esc(l)}</span>`).join('')}</li>`).join('')}</ul></section>` : '')
          + (rest.length ? `<section class="card wrecs wsteps"><span class="wrecs-h">${ICON.trendUp}Steigerungen</span><ul class="rl">${rest.map(i => `<li><span class="rn">${esc(i.name)}</span>${i.labels.map(l => `<span class="rv">${esc(l)}</span>`).join('')}</li>`).join('')}</ul></section>` : ''); })()}</div>
    ${d.edited ? `<span class="small muted">Nachträglich bearbeitet${d.editedBy && d.editedBy !== e.person ? ` von ${d.editedBy === cfg.me ? 'dir' : esc(d.editedBy)}` : ''} am ${fmtDate(d.edited)}, ${fmtTime(d.edited)}</span>` : ''}
    <section class="card">${d.entries.map(en => `<a class="sess" href="#uebung:${encodeURIComponent(en.exId)}" data-act="vl-go" data-id="${esc(en.exId)}" data-g="${en.type === 'kg' ? esc(en.g || '') : ''}" data-gr="${esc(en.gr || '')}"><div class="top"><b style="color:var(--fg)">${esc(enName(en))}${en.from ? ` <span class="small muted" style="font-weight:400">statt ${esc(en.from.name)}</span>` : ''}</b><span class="mono">${en.sets.length} ${en.sets.length === 1 ? 'Satz' : 'Sätze'}</span></div>${ssMark(en, d.day)}
      ${(() => { const ft = feelText(en); return `<div class="v">${fmtSets(en.type, en.sets)}</div>${ft ? `<div class="small muted ftx"><svg width="18" height="11" viewBox="0 0 22 14" fill="none" aria-label="Noch im Tank"><rect x="1" y="1" width="17" height="12" rx="3" stroke="currentColor" stroke-width="1.8"/><rect x="19.2" y="4.5" width="1.8" height="5" rx=".9" fill="currentColor"/></svg>${esc(ft)}</div>` : ''}`; })()}${workoutNotes(e, en)}</a>`).join('')}</section>
    ${e.person === cfg.me ? (wDelAsk === e.id
      ? `<section class="card"><b>Training endgültig löschen?</b><span class="small muted">Es verschwindet aus deinem Verlauf, der Statistik und der Rotation, auch bei deinen Buddies.</span><div class="btnrow"><button class="btn small danger" data-act="w-del-yes" data-id="${esc(e.id)}">Löschen</button><button class="btn small ghost" data-act="w-del-no">Abbrechen</button></div></section>`
      : `<div class="btnrow"><button class="btn glass" data-act="w-edit" data-id="${esc(e.id)}">Bearbeiten</button><button class="btn ghost danger-t" data-act="w-del" data-id="${esc(e.id)}">Löschen</button></div>`)
      : ''}`;
}
/* ---------- Abgeschlossenes Training bearbeiten: gleiche Karten und Möglichkeiten wie im Training ----------
   Das Training wird als eigener Entwurf (edraft) geladen. Beim Anzeigen und bei Aktionen tritt er kurz an die Stelle
   des laufenden Trainings, so laufen dieselben Karten und Knöpfe. Ein laufendes Training bleibt davon unberührt. */
let edraft = (() => { const d = LS.get('edraft', null); return d && d.edit && Array.isArray(d.items) ? d : null; })(), wDelAsk = null, devN = 8;
function withEd(fn) { const keep = draft; draft = edraft; try { return fn(); } finally { edraft = draft; draft = keep; } }
function edSetOf(type, x) {
  const base = { done: true, f: SET_FEEL[x.f] ? x.f : '', a: ADD_WHY[x.a] ? x.a : '' };
  if (type === 'time') return blankSet(null, { ...base, r: String(int(x.r) || '') });
  if (type === 'tr') return blankSet(null, { ...base, w: String(int(x.t) || ''), r: String(int(x.r) || '') });
  if (type === 'ca') return blankSet(null, { ...base, r: String(int(x.r) || ''), v: x.v ? fmtIn(num(x.v)) : '', u: x.u ? fmtIn(num(x.u)) : '' });
  const w = num(x.w);
  if (type === 'bw') return blankSet(null, { ...base, w: w ? fmtIn(Math.abs(w)) : '', neg: w < 0, r: String(int(x.r) || '') });
  return blankSet(null, { ...base, w: fmtIn(w), r: String(int(x.r) || '') });
}
const edItem = (ex, sets, extra = {}) => ({ ex, note: '', feel: '', wu: [], swappedFrom: null, swapBy: null, removed: false, hint: '', kind: '', sets, tt: isTimed(ex.type) ? ex.min : 0, rm: [], ...extra });
function openEdit(w) {
  const pl = planOf(w.person, w.data.plan)[w.data.day] || EMPTY_DAY;
  const planN = x => (w.data.deload ? Math.ceil((+x.sets || 1) / 2) : +x.sets || 1);
  const items = w.data.entries.map(en => {
    const L = libGet(en.exId), def = pl.exercises[exIx(pl.exercises, en.exId, en.gr || '')];
    const ex = def ? clone(def) : L ? exFromLib(L) : cleanEx({ id: en.exId, name: en.name, type: en.type });
    ex.type = en.type === 'kt' ? 'kg' : en.type;
    if (en.type === 'kt') Object.assign(ex, { kt: 1, min: KT_RANGE[0], max: KT_RANGE[1] });   // 3.11
    if (en.g) ex.gear = en.g;
    delete ex.mg; delete ex.ss; if (en.gr) ex.grip = en.gr; else delete ex.grip;
    const sets = en.sets.map(x => edSetOf(en.type, x));
    const n = def ? planN(def) - (en.rm ? en.rm.length : 0) : null;
    sets.forEach((x, j) => { if (x.a || (n != null && j >= n)) x.add = true; });
    if (w.abort && def) for (let j = sets.length; j < n; j++) sets.push(blankSet(null));   // offene Sätze eines abgebrochenen Trainings
    return edItem(ex, sets, { note: en.note || '', feel: en.feel || '', swappedFrom: en.from || null, tt: en.tt || (isTimed(en.type) || en.type === 'kt' ? ex.min : 0), rm: (en.rm || []).slice(), ...(en.ss ? { ssx: en.ss.x || 0 } : {}) });
  });
  w.data.entries.forEach((en, i) => { const n = w.data.entries[i + 1]; if (en.ss && n && n.ss && en.ss.w === n.exId && n.ss.w === en.exId && en.ss.k === 'a') items[i].ex.ss = items[i + 1].ex.ss = 'e' + i; });
  if (w.abort) pl.exercises.forEach(x => { if (!items.some(it => (it.ex.id === x.id && gripOf(it.ex) === gripOf(x)) || (it.swappedFrom && it.swappedFrom.id === x.id))) items.push(edItem(((y) => { const m = gripOf(y); delete y.mg; delete y.ss; if (m) y.grip = m; return y; })(clone(x)), Array.from({ length: planN(x) }, () => blankSet(null)))); });
  edraft = { edit: true, ref: w.id, person: w.person, day: w.data.day, ...(w.data.extra ? { extra: true, short: w.data.short || 'CAR' } : {}), title: w.data.title, start: w.data.start, deload: !!w.data.deload, swapIgnored: [], items };
  LS.set('edraft', edraft);
  location.hash = '#bearbeiten';
}
function viewEdit() {
  const { done, tot } = workCount(), other = draft.person !== cfg.me;
  return `<header class="trainhead" id="head">
      <div class="row"><a class="iconbtn" href="#training-log:${encodeURIComponent(draft.ref)}" aria-label="Zurück ohne Speichern">${ICON.left}</a><span class="count" id="tp-count">${trainCountText()}</span><span style="width:44px"></span></div>
      <div class="ttl"><div><h1 class="kurz">${esc(draft.short || dl(draft.day, draft.person))}</h1><div class="sub">Bearbeiten · ${other ? nm(draft.person) + ' · ' : ''}${fmtDate(draft.start)}</div></div>${draft.deload ? '<span class="pill dl">Deload</span>' : ''}</div>
      <div class="bar"><i id="tp-bar" style="width:${tot ? done / tot * 100 : 0}%"></i></div>
    </header>
    <main class="view notab">${other ? `<div class="small muted" style="padding:0 4px">${nm(draft.person)} sieht die Änderung in den Neuigkeiten und bekommt einen Hinweis in der Glocke.</div>` : ''}
      ${draft.items.map((it, i) => cardHtml(i)).join('')}
      <button class="btn glass" data-act="ed-addex">${ICON.plus} Übung hinzufügen</button></main>
    <div class="trainbar"><button class="btn primary" data-act="ed-save">Änderungen speichern</button><button class="btn x" data-act="ed-cancel" aria-label="Änderungen verwerfen">${ICON.x}</button></div>`;
}
// Tauschen oder Hinzufügen im Bearbeiten (läuft mit dem Bearbeiten-Entwurf)
function edPickForm(i) {
  const add = i === 'add', it = add ? null : draft.items[i];
  PK = { ctx: 'edit', ca: !!draft.extra, i, x: it ? it.ex : null, day: draft.day, sel: '', q: '', group: draft.extra ? 'Kondition' : add ? 'Alle' : 'Passend', exclude: fullIds(draft.items.map(t => t.ex)), day_: draft.items.map(t => t.ex), vals: null };
  if (it) PK.exclude.add(it.ex.id);
  PK.reopen = () => withEd(() => { const keep = PK; edPickForm(i); PK.sel = keep.sel; PK.q = keep.q; PK.vals = keep.vals; renderPick(); });
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet full form tone-${DAY_TONE[draft.day]}" id="edpick" novalidate>
    ${sheetHead(`${draft.person !== cfg.me ? nm(draft.person) + ' · ' : ''}${esc(dl(draft.day, draft.person))} · ${fmtDate(draft.start)}`, add ? 'Übung hinzufügen' : 'Übung tauschen')}
    <h2>${add ? 'Übung hinzufügen' : 'Übung tauschen'}</h2>
    <p class="help" style="margin:0">${add ? 'Für eine Übung, die gemacht, aber nicht eingetragen wurde. Die Sätze danach wie im Training eintragen und abhaken.' : `Ersetzt <b>${esc(it.ex.name)}</b> nur in diesem Training. Der Plan bleibt unverändert. Sätze, Wiederholungen und Bewertungen bleiben, das Gewicht nur bei gleicher Art.`}</p>
    ${pickBlock(add ? 'Übung suchen' : 'Ersatzübung suchen')}
    ${add ? `<label>Sätze<input class="inp" name="sets" inputmode="numeric" value="${esc(pkVal('sets', 3))}"></label>` : ''}
    <div class="err" id="ep-err" hidden></div>
    <div class="sbar"><button class="btn primary" type="submit">${add ? 'Hinzufügen' : 'Tauschen'}</button></div>
  </form></div>`;
  renderPick();
}
// Satzwerte beim Tausch: Wiederholungen und Bewertungen bleiben, Gewicht nur bei gleicher Art, Sekunden zwischen Zeit-Arten
function convDSet(from, to, x) {
  const o = { ...x }; if (from === to) return o;
  const secs = from === 'time' ? x.r : from === 'tr' ? x.w : '', reps = from === 'time' ? '' : x.r;
  Object.assign(o, { neg: false, alt: '', mk: '', lab: '', man: false });
  if (to === 'time') { o.r = secs || ''; o.w = ''; } else if (to === 'tr') { o.w = secs || ''; o.r = reps || ''; } else { o.w = ''; o.r = reps || ''; }
  if (!int(o.r) || to === 'kg' || (to === 'tr' && !int(o.w))) o.done = false;
  return o;
}
function submitEdPick(form) {
  const f = new FormData(form), err = m => { const e = $('#ep-err'); e.textContent = m; e.hidden = false; };
  const L = libGet(PK && PK.sel); if (!L) return err('Bitte wähle eine Übung aus der Bibliothek oder erstelle eine neue.');
  const gr = pickGrip(L, PK.day_, PK.q), ex = exFromLib(L, gr ? { grip: gr } : {});
  if (PK.i === 'add') {
    const n = int(f.get('sets')); if (!n || n > 10) return err('Sätze: bitte eine Zahl von 1 bis 10.');
    draft.items.push(edItem(ex, Array.from({ length: n }, () => blankSet(null))));
  } else {
    const it = draft.items[PK.i]; if (L.id === it.ex.id) return err('Das ist dieselbe Übung.');
    it.sets = it.sets.map(x => convDSet(it.ex.type, ex.type, x));
    if (!it.swappedFrom) it.swappedFrom = { id: it.ex.id, name: it.ex.name };
    if (it.swappedFrom.id === ex.id) it.swappedFrom = null;
    it.ex = ex; it.tt = isTimed(ex.type) ? (it.tt || ex.min) : 0;
  }
  saveDraft(); PK = null; $('#modal').innerHTML = ''; render();
  if (L.type === 'kg' && PK === null) toast('Gewicht eintragen und Sätze abhaken');
}
function saveEdit() {
  const w = wById(draft.ref);
  if (!w) { draft = null; LS.set('edraft', null); location.hash = '#verlauf'; return; }
  const kgEmpty = draft.items.find(it => it.ex.type === 'kg' && it.sets.some(x => (x.done || int(x.r) > 0) && !num(x.w)));
  if (kgEmpty) { toast(`${kgEmpty.ex.name}: Gewicht fehlt.`); return; }
  if (oddAny(() => saveEdit())) return;
  const entries = collectEntries();
  if (!entries.some(en => en.sets.length)) { toast('Trag mindestens einen Satz ein. Ganz löschen geht im Verlauf.'); return; }
  const sig = en => JSON.stringify([en.sets.map(z => [z.w, z.r, z.t, z.f || '', z.a || '']), en.note || '', en.rm || []]);
  const old = w.data.entries, ek = en => en.exId + '|' + (en.gr || ''), ssig = en => JSON.stringify(en.ss ? [en.ss.w, en.ss.k] : 0);
  const pair = en => old.find(x => ek(x) === ek(en)), gearCh = entries.some(en => { const o = pair(en); return o && o.g && en.g && o.g !== en.g; });
  const before = JSON.stringify(old.map(en => [ek(en), sig(en), ssig(en)])), after = JSON.stringify(entries.map(en => [ek(en), sig(en), ssig(en)]));
  const ref = w.id; draft = null; LS.set('edraft', null);
  if (before === after && !gearCh) { location.hash = '#training-log:' + ref; return; }
  const neu = entries.filter(en => !pair(en)), weg = old.filter(o => !entries.some(en => ek(en) === ek(o))), chg = [], take = id => { const i = weg.findIndex(o => o.exId === id); return i < 0 ? null : weg.splice(i, 1)[0]; };
  const rest = neu.filter(en => { if (!take(en.exId)) return true; if (!chg.includes('Griff korrigiert')) chg.push('Griff korrigiert'); return false; });
  rest.forEach(en => { chg.push(en.from && take(en.from.id) ? `${en.from.name} → ${enName(en)}` : `+ ${enName(en)}`); });
  weg.forEach(en => chg.push(`− ${enName(en)}`));
  if (old.some(o => o.ss && entries.some(en => ek(en) === ek(o) && !en.ss))) chg.push('Supersatz getrennt');
  if (gearCh || entries.some(en => { const o = pair(en) || (neu.includes(en) && old.find(x => x.exId === en.exId)); return o && sig(o) !== sig(en); })) chg.push('Werte korrigiert');
  addEvent('workout_edit', { ref, entries, chg, ...(w.person !== cfg.me ? { as: w.person } : {}) }, `${w.person !== cfg.me ? `Training von ${pname(w.person)}: ` : ''}${dl(w.data.day, w.person)} vom ${fmtDate(w.ts)} bearbeitet${chg.length ? ` (${chg.join(', ')})` : ''} · ` + entries.map(en => `${enName(en)}: ${fmtSets(en.type, en.sets)}${en.note ? ` (Notiz: ${en.note})` : ''}`).join(' | '));
  toast(w.person !== cfg.me ? `Gespeichert. ${pname(w.person)} bekommt einen Hinweis.` : 'Training gespeichert');
  location.hash = '#training-log:' + ref;
}
function closeModal() {
  if (LF && LF.opts && LF.opts.cancel && ($('#libform') || LF.view)) { const c = LF.opts.cancel; LF = null; c(); return; }
  if (PK && PK.ctx === 'merge' && PK.back && $('#mergeform')) { const b = PK.back; PK = null; const L = st().lib[b.id]; LF = null; if (L) libForm(L, b.opts); else $('#modal').innerHTML = ''; return; }
  PK = null; LF = null; $('#modal').innerHTML = '';
}
function viewProfile(p) {
  const s = st(), own = p === cfg.me;
  const ws = s.workouts.filter(w => w.person === p);
  const wk = weekStart();
  const counts = DAYS.map(d => ws.filter(w => w.data.day === d).length);   // Tage ohne Training werden unten ausgelassen
  const tot = ws.length;
  const bw = s.bw[p]; let ci = bw.length ? 0 : -1; bw.forEach((b, i) => { if (b.from <= todayStr()) ci = i; });
  const lb = ci >= 0 ? bw[ci] : null, pb = ci > 0 ? bw[ci - 1] : null;
  // 3.11.2: Veränderung zum vorherigen Eintrag in Prozent, eigene Zeile
  const bwD = lb && pb && pb.kg > 0 ? Math.round((lb.kg - pb.kg) / pb.kg * 1000) / 10 : null;
  const bwPct = bwD == null ? '' : `${bwD > 0 ? '+' : bwD < 0 ? '−' : '±'}${fmtN(Math.abs(bwD))} %`;
  const since = s.first[p];
  const meta = `${since ? 'Trainiert seit ' + new Date(since).toLocaleDateString('de-DE') : 'Noch keine Einträge'}`;
  // 3.10: eigenes Profil „Seit … · [Icon] Ziel ›“, Tippen öffnet die Einstellungen; „als Nächstes“ steht im Trainer auf Start
  const ownMeta = `<div class="pmeta"><span class="mono muted small">${since ? 'Seit ' + new Date(since).toLocaleDateString('de-DE') : 'Noch keine Einträge'}</span><a class="tgoal" href="#einstellungen" aria-label="Ziel: ${AIM_NAME[aimOf(p)]}, ändern">${AIM_ICON[aimOf(p)]}</a></div>`;
  const bid = (PROFILES[p] || {}).buddy_id;
  const idLine = own && bid ? `<button data-act="acct-copy" style="background:none;border:0;color:#fff;padding:2px 0;display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:-4px" aria-label="Buddy-ID ${esc(bid)} kopieren"><span class="mono" style="font-size:16px;font-weight:700;letter-spacing:.08em">#${esc(bid)}</span>${ICON.copy.replace(/18/g, '16')}</button>` : '';
  const goal = weekGoal(p), wkN = ws.filter(w => weekOf(w.ts) === weekOf(Date.now())).length, pzD = own ? pauseDaysInWeek(p, weekOf(Date.now())) : 0, eGoal = own ? effGoal(p, weekOf(Date.now())) : goal;
  const ring = `<div class="pf-ring">${avatar(p, 114)}${own ? `<button class="pf-qr" data-act="id-sheet" aria-label="Meinen QR-Code zeigen">${ICON.qr}</button>` : ''}${own ? `<label class="pf-cam" aria-label="Profilbild ändern">${ICON.cam.replace('width="22" height="22"', 'width="20" height="20"')}<input type="file" id="av-file" accept="image/*" hidden></label>` : ''}</div>`;
  const bar = `<section class="card"><div class="rowbetween"><span class="eyebrow">Trainings nach Tag</span><span class="mono muted small">${tot}</span></div>
      <div class="daybar">${tot ? DAYS.map((d, i) => counts[i] ? `<i class="t-${DAY_TONE[d]}" style="flex:${counts[i]}"></i>` : '').join('') : ''}</div>
      <div class="legend mono">${DAYS.map((d, i) => counts[i] || pdays(p).includes(d) ? `<span>${esc(dl(d, p))} ${counts[i]}</span>` : '').join('')}</div></section>`;
  if (own) {
    return `<div class="pf">${ring}<h1 class="display">${nm(p)}</h1>${idLine}${ownMeta}</div>
      <div class="stat2 pstat">
        <div class="card"><span class="val">${tot}</span><span class="eyebrow">Trainings</span><span class="sub">${wkN} diese Woche</span></div>
        <a class="card" href="#gewicht"><span class="val">${lb ? fmtN(lb.kg) + '<small> kg</small>' : '–'}</span><span class="eyebrow">Körpergewicht</span><span class="sub">${bwPct ? `<span aria-label="${bwPct} seit dem vorherigen Eintrag">${bwPct}</span>` : lb ? 'Erster Eintrag' : 'Eintragen'}</span></a>
      </div>
      <button class="card goalcard" data-act="goal-open"><span style="display:flex;align-items:center;gap:12px">${flameImg(p, 36)}<span style="flex:1;display:flex;flex-direction:column;text-align:left"><b>Wochenziel · ${pzD ? (eGoal ? `${eGoal} ${eGoal === 1 ? 'Training' : 'Trainings'}` : 'eingefroren') : `${goal} ${goal === 1 ? 'Training' : 'Trainings'}`}</b><span class="small muted">${pzD ? `statt ${goal} · ${pzD} ${pzD === 1 ? 'Tag' : 'Tage'} Pause diese Woche` : `${wkN} von ${goal} diese Woche`}${(PROFILES[p] || {}).week_goal_next && new Date((PROFILES[p] || {}).week_goal_from) > new Date() ? ` · ab ${new Date(PROFILES[p].week_goal_from).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}: ${PROFILES[p].week_goal_next}` : ''}</span></span>${ICON.right}</span></button>
      ${bar}
      ${healthDeclined() ? `<button class="vaultcard glass locked" data-act="vault-locked"><span class="ic">${ICON.lock}<svg class="slash" viewBox="0 0 50 50" fill="none" stroke-linecap="round" aria-hidden="true"><path d="M10 10L40 40" stroke="#000" stroke-width="6"/><path d="M10 10L40 40" stroke="currentColor" stroke-width="2"/></svg></span><span style="flex:1;display:flex;flex-direction:column;gap:2px;text-align:left"><b>Vault</b><span class="small muted">Gesperrt · Einwilligung fehlt</span></span>${ICON.right}</button>` : `<a class="vaultcard glass" href="#vault"><span class="ic">${ICON.lock}</span><span style="flex:1;display:flex;flex-direction:column;gap:2px"><b>Vault</b><span class="small muted">${vmeta() ? 'Private Bilder · nur für dich' : 'Private Fortschrittsbilder · Code festlegen'}</span></span>${ICON.right}</a>`}
      ${galleryHTML()}`;
  }
  const recent = ws.slice().reverse().slice(0, 3);
  return `<div class="pf">${ring}<h1 class="display">${nm(p)}</h1><span class="mono muted small">${meta}${crewMates().includes(p) ? ' · in deiner Crew' : ''}</span></div>
    <div class="stat2 pstat">
      <div class="card"><span class="val">${tot}</span><span class="eyebrow">Trainings</span></div>
      <div class="card"><span class="val">${wkN}<small> / ${goal}</small></span><span class="eyebrow">Diese Woche</span></div>
    </div>
    <a class="btn primary" href="#chat:${encodeURIComponent(p)}">Nachricht schreiben</a>
    ${bar}
    ${recent.length ? `<section class="card" style="padding:4px 16px"><div class="feed">${recent.map(feedItem).join('')}</div></section>` : ''}`;
}
async function setAvatar(file, crew) {
  try {
    let q = 0.8, data = '';
    const c = await resizeImage(file, 220, true);
    do { data = c.toDataURL('image/jpeg', q); q -= 0.1; } while (data.length > 40000 && q > 0.3);
    if (data.length > 40000) { toast('Das Bild ist zu groß. Bitte ein anderes wählen.'); return; }
    if (crew) { if (!isOwner()) return; addEvent('crew_avatar', { crew: CREW.id, img: data }, 'Crew-Bild aktualisiert'); toast('Crew-Bild gespeichert'); render(); return; }
    addEvent('avatar', { img: data }, 'Profilbild aktualisiert');
    toast('Profilbild gespeichert'); render();
  } catch (e) { toast('Das Bild konnte nicht gelesen werden.'); }
}

/* ---------- Vault ---------- */
const PIN_TITLE = { unlock: 'Gib deinen Code ein', set1: 'Lege einen 4-stelligen Code fest', set2: 'Code zur Bestätigung wiederholen', old: 'Aktuellen Code eingeben', new1: 'Neuen 4-stelligen Code eingeben', new2: 'Neuen Code wiederholen' };
function pinPad() {
  const mode = VAULT.mode;
  const dots = [0, 1, 2, 3].map(i => `<i class="${i < VAULT.pin.length ? 'on' : ''}"></i>`).join('');
  const k = n => `<button class="key" data-act="pin" data-v="${n}">${n}</button>`;
  return `<div class="lock"><span class="ic glass">${ICON.lock}</span><h1 class="display" style="font-size:40px">Vault</h1>
    <span class="muted">${PIN_TITLE[mode]}</span>
    <div class="pins ${VAULT.bad ? 'bad' : ''}" aria-label="${VAULT.pin.length} von 4 Ziffern eingegeben">${dots}</div>
    ${VAULT.msg ? `<span class="${/Falsch|stimmen|Zu viele/.test(VAULT.msg) ? 'err' : 'muted'}">${esc(VAULT.msg)}</span>` : ''}
    <div class="pad">${k(1)}${k(2)}${k(3)}${k(4)}${k(5)}${k(6)}${k(7)}${k(8)}${k(9)}<a class="key plain" href="#${mode === 'old' || mode.startsWith('new') ? 'einstellungen' : 'profil'}">Abbrechen</a>${k(0)}<button class="key plain" data-act="pin-del" aria-label="Letzte Ziffer löschen">${ICON.del}</button></div>
    ${mode === 'set1' && !VAULT.restore ? `<a class="lnk" href="#vault-wiederherstellen" style="font-weight:600">Schon einen Vault? Wiederherstellen</a>` : ''}
    <span class="small muted" style="max-width:300px">${VAULT.restore ? `Schlüssel passt. Lege jetzt den Code für dieses Handy fest${VAULT.restore.n ? `, danach ${VAULT.restore.n === 1 ? 'wird 1 Bild' : `werden ${VAULT.restore.n} Bilder`} geladen` : ''}.` : mode === 'set1' || mode === 'set2' ? 'Den Code brauchst du bei jedem Öffnen auf diesem Handy.' : 'Nur mit deinem Code lesbar. Niemand sonst sieht deine Bilder.'}</span></div>`;
}
function viewRecoveryKey() {
  return `<div class="lock"><span class="ic glass">${ICON.key}</span><h1 class="display" style="font-size:min(26px,7vw)">Dein Wiederherstellungs&shy;schlüssel</h1>
    <span class="muted" style="max-width:330px">Damit holst du deine Bilder auf ein neues Handy. Speichere ihn jetzt an einem sicheren Ort, z. B. in Apple Passwörter oder einer gesperrten Notiz.</span>
    <div class="rkey mono" id="rk-show">${VAULT.showKey.split('-').map(g => `<span>${g}</span>`).join('')}</div>
    <button class="btn glass" data-act="rk-copy" style="min-width:200px">Kopieren</button>
    <button class="btn primary" data-act="rk-done" style="min-width:260px">Ich habe ihn gespeichert</button>
    <span class="small muted" style="max-width:320px">Ohne diesen Schlüssel lassen sich die Bilder bei einem Handywechsel nicht wiederherstellen. Gib ihn niemandem, auch nicht deinen Buddys.</span></div>`;
}
function viewRestore() {
  return `<div class="form">
    <h1 class="display" style="font-size:30px">Vault wieder&shy;herstellen</h1>
    <p class="muted" style="margin:0">Gib deinen Wiederherstellungsschlüssel ein. Danach legst du einen Code für dieses Handy fest und deine Bilder werden aus der Sicherung geladen.</p>
    ${vmeta() ? `<section class="card notice"><b>Ersetzt den Vault auf diesem Handy</b><span class="small">Der jetzige Vault und sein Schlüssel werden ersetzt. Bilder, die du nur darin gespeichert hast, gehen verloren. Die Sicherung in der Tabelle bleibt unangetastet, bis der neue Code festgelegt ist.</span></section>` : ''}
    <label>Wiederherstellungsschlüssel<textarea class="inp mono" id="rk-in" rows="2" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"></textarea></label>
    <div class="err" id="rk-err" hidden></div>
    <button class="btn primary" id="rk-go" data-act="rk-restore">Weiter</button>
  </div>`;
}
function viewVault() {
  if (!vmeta()) { if (VAULT.mode !== 'set2') VAULT.mode = 'set1'; return pinPad(); }
  if (!VAULT.key || VAULT.mode !== 'unlock') return pinPad();
  if (VAULT.showKey) return viewRecoveryKey();
  const list = VAULT.entries || [];
  const items = list.map(e => `<div class="en">
      <div class="rowbetween"><b class="mono" style="font-size:14px">${fmtLong(e.date + 'T12:00')}</b><span class="mono muted small">${relDay(e.date + 'T12:00')}</span></div>
      <div class="photo"><img data-vimg="${esc(e.id)}" alt="Fortschrittsbild vom ${esc(e.date)}">${e.bw ? `<span class="bwtag">${fmtN(e.bw)} kg</span>` : ''}</div>
      ${e.note ? `<p class="quote">${esc(e.note)}</p>` : ''}
      ${VAULT.del === e.id ? `<div class="confirm"><b>Bild endgültig löschen?</b><div class="btnrow"><button class="btn small danger" data-act="v-del-yes" data-id="${esc(e.id)}">Löschen</button><button class="btn small ghost" data-act="v-del-no">Abbrechen</button></div></div>` : `<button class="addset" data-act="v-del" data-id="${esc(e.id)}" style="align-self:flex-start;color:var(--dim)">Löschen</button>`}
    </div>`).join('');
  return `<div class="rowbetween" style="align-items:flex-end"><div style="display:flex;flex-direction:column;gap:6px"><h1 class="display" style="font-size:40px">Vault</h1><span class="mono muted small">${list.length} ${list.length === 1 ? 'Bild' : 'Bilder'}${list.length ? ' · seit ' + new Date(list[list.length - 1].date + 'T12:00').toLocaleDateString('de-DE') : ''}</span></div><a class="btn primary small" href="#vault-neu">${ICON.plus} Foto</a></div>
    ${VAULT.msg ? `<span class="muted small">${esc(VAULT.msg)}</span>` : ''}
    ${list.length ? `<div class="tl">${items}</div>` : `<section class="card"><div class="empty">Noch keine Bilder. Mit „Foto“ legst du dein erstes Fortschrittsbild an. Tipp: gleiche Stelle, gleiches Licht, gleiche Pose.</div></section>`}`;
}
function viewVaultNew() {
  const cur = bwAt(cfg.me, new Date()); const lb = cur == null ? null : { kg: cur };
  return `<form class="form" id="vaultform" novalidate>
    <h1 class="display" style="font-size:30px">Neuer Eintrag</h1>
    <div class="pickphoto glass">${VAULT.photoUrl ? `<img src="${VAULT.photoUrl}" alt="Gewähltes Foto">` : `${ICON.cam}<b>Foto aufnehmen oder auswählen</b><span class="small muted">Tipp: gleiche Stelle, gleiches Licht, gleiche Pose</span>`}
      <input type="file" id="vn-file" accept="image/*" aria-label="Foto aufnehmen oder auswählen"></div>
    <div class="grid2"><label>Datum<input class="inp mono" type="date" id="vn-date" name="date" value="${todayStr()}" max="${todayStr()}"></label>
      <label>Gewicht (kg)<input class="inp mono" id="vn-bw" name="bw" inputmode="decimal" value="${lb ? fmtIn(lb.kg) : ''}" placeholder="optional"></label></div>
    <label>Notiz<textarea id="vn-note" name="note" rows="3" maxlength="2000" placeholder="z. B. Pump nach B&T, Brust oben voller"></textarea></label>
    <div class="err" id="vn-err" hidden></div>
    <button class="btn primary" id="vn-save" type="submit">Im Vault speichern</button>
    <span class="small muted" style="text-align:center">Wird verschlüsselt gespeichert und in deinem Konto gesichert. Lesbar nur mit deinem Schlüssel, sonst sieht es niemand.</span>
  </form>`;
}

/* ---------- Körpergewicht ---------- */
function viewBodyweight() {
  const me = cfg.me, list = st().bw[me];
  const ws = st().workouts.filter(w => w.person === me);
  const pts = list.map(b => ({ t: +new Date(b.from + 'T12:00'), v: b.kg }));
  const fmtD = k => new Date(k + 'T12:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const prevDay = k => { const d = new Date(k + 'T12:00'); d.setDate(d.getDate() - 1); return dateKey(d); };
  const periods = list.map((b, i) => {
    const next = list[i + 1], to = next ? prevDay(next.from) : null;
    const n = ws.filter(w => { const k = dateKey(w.ts); return (i === 0 || k >= b.from) && (!next || k < next.from); }).length;
    const range = i === 0 && list.length > 1 ? `bis ${fmtD(to)}` : next ? `${fmtD(b.from)} – ${fmtD(to)}` : `ab ${fmtD(b.from)}`;
    const note = !next ? 'aktuell' : i === 0 ? 'gilt auch für alle Trainings davor' : '';
    return `<div class="sess"><div class="top"><span class="mono" style="color:var(--fg)">${range}</span><span class="mono" style="color:var(--fg);font-weight:700">${fmtN(b.kg)} kg</span></div><span class="small muted">${[note, `${n} ${n === 1 ? 'Training' : 'Trainings'}`].filter(Boolean).join(' · ')}</span></div>`;
  }).reverse().join('');
  return `<h1 class="display" style="font-size:30px">Körpergewicht</h1>
    <section class="card form">
      <b>Neuer Eintrag</b>
      <div class="grid2"><label>Gilt ab<input class="inp mono" type="date" id="bw-from" value="${todayStr()}" max="${todayStr()}"></label>
        <label>Gewicht<span class="field"><input id="bw-in" inputmode="decimal" autocomplete="off" placeholder="82,4" aria-label="Körpergewicht in kg"><span>kg</span></span></label></div>
      <button class="btn primary" data-act="bw-save">Eintragen</button>
      <span class="help">Ein älteres Datum korrigiert genau diesen Zeitraum. Trainings rechnen mit dem Wert, der an ihrem Tag galt. ${(PROFILES[cfg.me] || {}).share_weight ? 'Deine Buddys sehen dein Körpergewicht (Freigabe in den Einstellungen).' : 'Nur du siehst dein Körpergewicht. Freigeben kannst du es in den Einstellungen.'}</span>
    </section>
    ${list.length > 1 ? `<section class="card chart"><b>Verlauf (kg)</b>${chartSvg([{ color: '#fff', points: pts }], 'Körpergewicht')}</section>` : ''}
    <section class="card">${periods || '<div class="empty">Noch kein Eintrag. Körpergewichtsübungen rechnen erst mit Gesamtlast, wenn hier ein Wert steht.</div>'}</section>`;
}

/* ---------- Notizen ---------- */

/* ---------- Planänderungen (Glocke) ---------- */
function viewBell() {
  const list = bellItems(), other = partner(), s = st();
  const label = { open: 'Neu', dismissed: 'Ausgeblendet', diverged: 'Weicht ab' };
  const oldOf = x => { const dec = s.decisions[cfg.me + '|' + x.pc.id]; return x.status !== 'open' && Date.now() - new Date((dec && dec.ts) || x.pc.ts) > 14 * 864e5; };
  const items = list.map(x => {
    const c = x.pc, inDraft = draft && draft.plan !== 'mine' && draft.day === x.day && !!s.plans[c.person][x.day];
    return `<section class="card" style="gap:14px">
      <div style="display:flex;align-items:center;gap:10px">${avatar(c.person, 36)}<div style="flex:1;display:flex;flex-direction:column"><b>${nm(c.person)}</b><span class="mono muted small">${fmtDate(c.ts)} · ${fmtTime(c.ts)}${x.status === 'diverged' ? ' · du hast den Tag danach geändert' : ''}</span></div><span class="pill ${x.status}">${label[x.status]}</span></div>
      <div style="display:flex;align-items:center;gap:8px"><span class="day t-${DAY_TONE[x.day]} lg">${esc((s.plans[c.person][x.day] || s.plans[cfg.me][x.day] || {}).short || DAY_SHORT[x.day])}</span><b style="font-size:16px">${esc((s.plans[c.person][x.day] || s.plans[cfg.me][x.day] || {}).title || '')}</b></div>
      ${diffList(x.diff)}
      <span class="small muted">Deine abweichenden Übungen und persönlichen Werte bleiben erhalten.</span>
      <div class="btnrow"><button class="btn primary" data-act="accept" data-id="${esc(c.id)}">In meinen Plan übernehmen</button>
        ${x.status === 'open' ? `<button class="btn" data-act="dismiss" data-id="${esc(c.id)}">Ausblenden</button>` : ''}</div>
      ${inDraft ? `<button class="btn ghost" data-act="accept-draft" data-id="${esc(c.id)}">Übernehmen und ins laufende Training</button><span class="small muted">Eingaben bleiben erhalten. Übungen mit Einträgen, die wegfallen, bleiben im Training als „Nicht mehr im Plan“.</span>` : ''}
    </section>`;
  });
  const recent = items.filter((h, i) => !oldOf(list[i])), older = items.filter((h, i) => oldOf(list[i]));
  const mine = DAYS.map(d => s.lastChange[cfg.me + '|' + d]).filter(Boolean);
  const mates = crewMates();
  const mineHtml = mine.map(c => {
    const b = s.plans[cfg.me][c.data.day];
    const open = mates.filter(o => { const a = s.plans[o][c.data.day]; return !((!a && !b) || (!!a && !!b && !sharedDiff(a, b).length)); });
    const same = !open.length, other = open[0] || mates[0];
    return `<div class="sess"><div class="top"><span style="display:flex;gap:8px;align-items:center;color:var(--fg)">${dayChip(c.data.day)}<b>${esc(c.data.title)}</b></span><span class="pill ${same ? 'accepted' : ''}">${same ? (mates.length > 1 ? 'bei allen gleich' : `bei ${nm(other)} gleich`) : `bei ${open.map(nm).join(', ')} offen`}</span></div><span class="mono muted small">zuletzt gespeichert ${fmtDate(c.ts)}, ${fmtTime(c.ts)}</span></div>`;
  }).join('');
  const nts = notices();
  return `${nts.length ? `<h1 class="display" style="font-size:30px">Hinweise</h1>${nts.map(noticeCard).join('')}` : ''}<h1 class="display" style="font-size:30px">Plan&shy;änderungen</h1>
    <p class="muted small" style="margin:0">Wenn jemand aus deiner Crew gemeinsame Übungen im Crew-Plan ändert, siehst du es hier. Abweichende Übungen und persönliche Werte lösen keine Meldung aus.</p>
    ${recent.join('') || `<section class="card"><div class="empty">${older.length ? 'Nichts Neues.' : hasCrew() ? 'Keine Unterschiede. Eure gemeinsamen Übungen sind gleich.' : 'Planänderungen gibt es, sobald du in einer Crew bist.'}</div></section>`}
    ${older.length ? `<details class="older"><summary>Ältere (${older.length})</summary><div style="display:flex;flex-direction:column;gap:12px;padding-top:12px">${older.join('')}</div></details>` : ''}
    ${mine.length && mates.length ? `<div class="sec-title"><h2>Deine Änderungen</h2></div><section class="card">${mineHtml}</section>` : ''}`;
}
// 3.5: Anpassungsvorschläge aus der Crew direkt auf dem Start und im Training (nur offene, nur für den Tag, der dran ist)
const VOR_OPEN = new Set();
const vorItems = day => bellItems().filter(x => x.status === 'open' && x.day === day && x.diff.length).sort((a, b) => new Date(b.pc.ts) - new Date(a.pc.ts));
function vorBlock(day, inDraft) {
  const list = vorItems(day); if (!list.length) return '';
  const key = (inDraft ? 't|' : 's|') + day, open = VOR_OPEN.has(key);
  const lab = list.length === 1 ? 'Anpassungsvorschlag' : `${list.length} Anpassungsvorschläge`;
  const body = open ? list.map(x => `<div class="vp"><div class="vpr">${avatar(x.pc.person, 28)}<span class="vpn"><b>${nm(x.pc.person)}</b><span class="mono">${fmtDate(x.pc.ts)}</span></span><button class="rb" data-act="dismiss" data-id="${esc(x.pc.id)}" aria-label="Ablehnen">${ICON.x}</button><button class="rb ok" data-act="vor-ok" data-id="${esc(x.pc.id)}" data-d="${inDraft ? 1 : 0}" aria-label="Übernehmen">${ICON.check}</button></div><ul class="vl">${x.diff.map(d => `<li>${esc(diffText(d))}</li>`).join('')}</ul></div>`).join('') : '';
  return `<div class="vor t-${DAY_TONE[day]}${open ? ' open' : ''}"><button class="vhead" data-act="vor-toggle" data-k="${esc(key)}" aria-expanded="${open}"><span class="vic">${ICON.swap}</span><span>${lab}</span><i class="vdot"></i><span class="vchev">${ICON.right}</span></button>${body}</div>`;
}
function acceptChange(changeId, intoDraft) {
  const s = st(), c = s.changes[changeId]; if (!c) return;
  const theirs = s.plans[c.person][c.data.day];
  const merged = theirs ? mergePlan(s.plans[cfg.me][c.data.day] || EMPTY_DAY, theirs) : { deleted: true };
  addEvent('plan_decision', { changeId, decision: 'accepted', result: merged }, `Änderung von ${c.person} an ${dl(c.data.day)} übernommen`);
  if (builder && !Object.values(builder.dirty).some(Boolean)) builder = null;
  if (intoDraft && draft && draft.day === c.data.day && !merged.deleted) { applyToDraft(merged); toast(`${dl(c.data.day)} übernommen, auch ins laufende Training`); location.hash = '#training'; return; }
  toast(`${dl(c.data.day)} übernommen. Gilt ab dem nächsten Training.`);
  render();
}
function dismissChange(changeId) {
  const c = st().changes[changeId]; if (!c) return;
  addEvent('plan_decision', { changeId, decision: 'dismissed' }, `Änderung von ${c.person} an ${dl(c.data.day)} ausgeblendet`);
  toast('Ausgeblendet. Du kannst sie später noch übernehmen.');
  render();
}

/* ======================= Notizen (ab 3.0) =======================
   Eigene Tabelle „notes“, getrennt von den Trainings. Privat: nur ich, über alle Pläne. Crew: alle in meiner Crew.
   Offline zuerst: Änderungen stehen sofort in NOTES (mit „pend“) und gehen beim nächsten Sync an die Datenbank. */
let NOTES = (() => { const v = LS.get('notes', []); return Array.isArray(v) ? v : []; })();
const NOTE_OPEN = new Set();                        // aufgeklappte „Mehr …“ je Übung und Art
const ICON_LOCK14 = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const ICON_CREW14 = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/></svg>';
const ICON_DOWN14 = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const ICON_UP14 = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>';
function saveNotes() { LS.set('notes', NOTES); }
const liveNotes = () => NOTES.filter(n => n.pend !== 'del');
// Übungs-Kennung über Zusammenführungen in der Bibliothek auflösen
const noteEx = n => { const lib = st().lib; return lib ? libTarget(lib, n.ex_id) : n.ex_id; };
function notesFor(exId, k = 'crew') {
  const all = liveNotes().filter(n => noteEx(n) === exId).sort((a, b) => b.ts.localeCompare(a.ts));
  const priv = all.filter(n => n.scope === 'private' && n.user_id === cfg.me);
  const crew = k === 'crew' && hasCrew() ? all.filter(n => n.scope === 'crew' && n.crew_id === CREW.id) : [];
  return { priv, crew };
}
// Zeit: heute nur die Uhrzeit, sonst das Datum (ohne Namen mit Wochentag)
function noteWhen(ts, withDay) {
  if (dateKey(ts) === todayStr()) return fmtTime(ts);
  const d = new Date(ts);
  return (withDay ? ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'][d.getDay()] + ' ' : '') + `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.`;
}
function noteItem(n, solo) {
  const who = n.user_id === cfg.me ? 'Ich' : nm(n.user_id);
  const ed = n.edited_at ? ' <span class="edited">· bearbeitet</span>' : '';
  return solo
    ? `<div class="item solo" data-note="${esc(n.id)}"><span class="meta"><span class="t">${noteWhen(n.ts, true)}</span>${ed}</span><p>${esc(n.body)}</p></div>`
    : `<div class="item" data-note="${esc(n.id)}">${avatar(n.user_id, 18)}<span class="meta"><b>${who}</b> · <span class="t">${noteWhen(n.ts)}</span>${ed}</span><p>${esc(n.body)}</p></div>`;
}
// Ein Abschnitt: neueste Notiz, darunter „Mehr …“ (höchstens drei ältere), danach der Verweis in die Notizen-Ansicht
function noteSec(exId, list, kind, k, label) {
  if (!list.length) return '';
  const solo = kind === 'priv', key = exId + '|' + kind, open = NOTE_OPEN.has(key), older = list.slice(1);
  const ic = kind === 'priv' ? ICON_LOCK14 : ICON_CREW14;
  const more = older.length ? `<button type="button" class="more${solo ? ' solo-more' : ''}" data-act="note-more" data-v="${esc(key)}" aria-expanded="${open}">${open ? 'Weniger' : 'Mehr …'} ${ic}<span class="mono">${older.length}</span>${open ? ICON_UP14 : ICON_DOWN14}</button>` : '';
  const target = kind === 'priv' ? 'mine' : 'crew';
  const all = open && older.length > 3 ? `<a class="all" href="#notizen:${target}:${encodeURIComponent(exId)}">${kind === 'priv' ? 'Alle privaten Notizen' : 'Alle Crew-Notizen'} ›</a>` : '';
  return `<div class="sec">${label ? `<div class="lab">${kind === 'priv' ? ICON.lock.replace(/width="22" height="22"/, 'width="14" height="14"') : ICON_CREW14}${label}</div>` : ''}${noteItem(list[0], solo)}${more}${open ? `<div class="older${solo ? ' solo' : ''}">${older.slice(0, 3).map(n => noteItem(n, solo)).join('')}</div>${all}` : ''}</div>`;
}
// Notizen zu einer Übung in Plan und Training. Mein Plan: nur der private Teil, ohne Überschrift.
function notesBlock(exId, k) {
  const { priv, crew } = notesFor(exId, k);
  if (!priv.length && !crew.length) return '';
  if (k === 'mine') return `<div class="n3">${noteSec(exId, priv, 'priv', k, '')}</div>`;
  return `<div class="n3">${noteSec(exId, priv, 'priv', k, 'Privat')}${noteSec(exId, crew, 'crew', k, 'Crew')}</div>`;
}
// Neue Notiz anlegen (aus dem Training)
function addNote({ scope, plan, exId, day, workoutId, body, ts }) {
  body = String(body || '').trim().slice(0, 2000); if (!body) return null;
  if (scope === 'crew' && !hasCrew()) scope = 'private';
  const n = { id: uid(), user_id: cfg.me, scope, crew_id: scope === 'crew' ? CREW.id : null, plan: plan === 'mine' ? 'mine' : 'crew', ex_id: exId, day: day || null, workout_id: workoutId || null, ts: ts || new Date().toISOString(), body, edited_at: null, pend: 'ins' };
  NOTES.push(n); saveNotes(); return n;
}
function editNote(id, body) {
  const n = NOTES.find(x => x.id === id && x.user_id === cfg.me); body = String(body || '').trim().slice(0, 2000);
  if (!n || !body || body === n.body) return;
  n.body = body; n.edited_at = new Date().toISOString(); if (n.pend !== 'ins') n.pend = 'upd'; saveNotes();
}
function deleteNote(id) {
  const i = NOTES.findIndex(x => x.id === id && x.user_id === cfg.me); if (i < 0) return;
  if (NOTES[i].pend === 'ins') NOTES.splice(i, 1); else NOTES[i].pend = 'del';
  saveNotes();
}
// Notizen aus 2.2.1 (im Training gespeichert) einmalig als Crew-Notizen übernehmen, nur die eigenen
function legacyNotes() {
  if (LS.get('notes.mig.' + cfg.me, false)) return;
  // Übernommene Konten: die Crew entsteht erst, wenn der Buddy auch übernommen hat. Bis dahin warten, damit die Notizen geteilt bleiben.
  if (!hasCrew() && PROFILES[cfg.me] && PROFILES[cfg.me].legacy_name) return;
  const have = new Set(NOTES.map(n => n.id));
  st().workouts.filter(w => w.person === cfg.me).forEach(w => (w.data.entries || []).forEach(en => {
    const body = String(en.note || '').trim(); if (!body) return;
    const id = `legacy-${w.id}-${en.exId}`.slice(0, 80); if (have.has(id)) return;
    NOTES.push({ id, user_id: cfg.me, scope: hasCrew() ? 'crew' : 'private', crew_id: hasCrew() ? CREW.id : null, plan: 'crew', ex_id: en.exId, day: w.data.day, workout_id: w.id, ts: w.ts, body: body.slice(0, 2000), edited_at: null, pend: 'ins' });
  }));
  saveNotes(); LS.set('notes.mig.' + cfg.me, true);
}
const noteRow = n => ({ id: n.id, scope: n.scope, crew_id: n.crew_id, plan: n.plan, ex_id: n.ex_id, day: n.day, workout_id: n.workout_id, ts: n.ts, body: n.body });
let notesSyncing = null;
function notesSync() {
  if (notesSyncing) return notesSyncing;
  if (!cfg.me || cfg.key !== 'supabase' || navigator.onLine === false) return Promise.resolve();
  notesSyncing = (async () => {
    let changed = false;
    try {
      legacyNotes();
      for (const n of NOTES.filter(x => x.pend && x.user_id === cfg.me)) {
        let r;
        if (n.pend === 'ins') r = await sb.from('notes').upsert([noteRow(n)], { onConflict: 'id', ignoreDuplicates: true });
        else if (n.pend === 'upd') r = await sb.from('notes').update({ body: n.body, edited_at: n.edited_at }).eq('id', n.id);
        else r = await sb.from('notes').delete().eq('id', n.id);
        if (r.error) {
          const c = sbErr(r.error);
          if (c.code === 'network') throw r.error;
          n.err = String(c.msg || '').includes('anders') ? 'Bitte formuliere die Notiz anders.' : 'Nicht gespeichert';
          if (n.pend === 'del') { n.pend = null; delete n.err; }   // gibt es schon nicht mehr
          else n.pend = null;
          if (n.err && n.ts && !String(n.id).startsWith('legacy-')) toast(n.err);
          NOTES = NOTES.filter(x => x !== n || !x.err); changed = true; continue;
        }
        if (n.pend === 'del') NOTES = NOTES.filter(x => x !== n); else n.pend = null;
        changed = true;
      }
      saveNotes();
      const r = await sb.from('notes').select('id,user_id,scope,crew_id,plan,ex_id,day,workout_id,ts,body,edited_at').order('ts', { ascending: false }).limit(3000);
      if (r.error) throw r.error;
      const keep = NOTES.filter(n => n.pend);
      const next = (r.data || []).map(n => ({ ...n, ts: new Date(n.ts).toISOString() })).filter(n => !keep.some(k => k.id === n.id)).concat(keep);
      if (JSON.stringify(next.map(n => [n.id, n.body, n.edited_at])) !== JSON.stringify(NOTES.map(n => [n.id, n.body, n.edited_at]))) changed = true;
      NOTES = next; saveNotes();
    } catch (e) { /* nächster Versuch beim nächsten Sync */ }
    finally { notesSyncing = null; if (changed && ['plan', 'notizen', 'training', 'training-log'].includes(view)) safeRender(); }
  })();
  return notesSyncing;
}
/* Gedrückt halten auf einer Notiz: eigene bearbeiten oder löschen, fremde melden */
let NG = null;
document.addEventListener('pointerdown', ev => {
  if (ev.pointerType === 'mouse' && ev.button !== 0) return;
  const it = ev.target.closest('.n3 .item[data-note]'); if (!it) return;
  NG = { id: it.dataset.note, x0: ev.clientX, y0: ev.clientY };
  NG.lp = setTimeout(() => { if (NG) { if (navigator.vibrate) navigator.vibrate(8); openNoteMenu(NG.id); NG = null; } }, 450);
});
document.addEventListener('pointermove', ev => { if (NG && (Math.abs(ev.clientX - NG.x0) > 10 || Math.abs(ev.clientY - NG.y0) > 10)) { clearTimeout(NG.lp); NG = null; } });
['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => { if (NG) { clearTimeout(NG.lp); NG = null; } }));
function openNoteMenu(id, mode) {
  const n = liveNotes().find(x => x.id === id); if (!n) return;
  const mine = n.user_id === cfg.me;
  const ic = d => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  if (mode === 'edit') {
    $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet form" id="noteedit" data-id="${esc(id)}" novalidate>
      <span class="eyebrow">${n.scope === 'crew' ? ICON_CREW14 + ' Crew-Notiz' : ICON_LOCK14 + ' Private Notiz'}</span><h2>Notiz bearbeiten</h2>
      <textarea class="inp" id="ne-body" rows="4" maxlength="2000">${esc(n.body)}</textarea>
      <div class="btnrow col"><button class="btn primary" type="submit">Speichern</button><button class="btn ghost" type="button" data-act="mclose">Abbrechen</button></div></form></div>`;
    setTimeout(() => { const t = $('#ne-body'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }, 30);
    return;
  }
  if (mode === 'del') {
    sheet(`<h2>Notiz löschen?</h2><div class="cdel-prev">${esc(n.body)}</div><p class="muted" style="margin:0">${n.scope === 'crew' ? 'Sie verschwindet auch bei deiner Crew.' : 'Sie verschwindet auf all deinen Geräten.'}</p>
      <div class="btnrow col"><button class="btn danger" data-act="note-del-yes" data-id="${esc(id)}">Löschen</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`);
    return;
  }
  $('#modal').innerHTML = `<div class="cm-ov" data-act="mclose-bg"><div class="cm-box them" role="dialog" aria-modal="true" aria-label="Notiz">
    <div class="cm-msg">${esc(n.body)}</div>
    <div class="cm-acts">${mine
      ? `<button type="button" data-act="note-edit" data-id="${esc(id)}">Bearbeiten${ic('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>')}</button>
         <button type="button" class="danger-t" data-act="note-del" data-id="${esc(id)}">Löschen${ic('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>')}</button>`
      : `<button type="button" data-act="note-copy" data-id="${esc(id)}">Kopieren${ic('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>')}</button>
         <button type="button" class="danger-t" data-act="note-report" data-id="${esc(id)}">Melden${ic('<path d="M5 21V4h11l-1.5 4L16 12H5"/>')}</button>`}</div>
  </div></div>`;
}
async function reportNote(id) {
  const n = liveNotes().find(x => x.id === id); if (!n) return;
  const r = await sb.from('reports').insert({ target_type: 'note', target_id: id, content: n.body.slice(0, 4000) });
  const h = LS.get('notes.hidden.' + cfg.me, []); if (!h.includes(id)) h.push(id); LS.set('notes.hidden.' + cfg.me, h);
  NOTES = NOTES.filter(x => x.id !== id || x.user_id === cfg.me); saveNotes();
  closeModal(); toast(r.error ? 'Ausgeblendet. Melden klappt beim nächsten Mal.' : 'Gemeldet und ausgeblendet'); safeRender();
}

/* Notizen-Ansicht: eine Karte pro Übung mit allen Notizen, sortiert nach der neuesten Notiz.
   Crew-Plan: Crew-Notizen, Filter nach Person. Mein Plan: private Notizen, Filter nach Tag.
   Aus dem Training: Sprung zur Übung, Rest abgedunkelt bis zum ersten Scrollen oder Tippen. */
let notesFilter3 = { crew: 'all', mine: 'all' }, NOTE_FOCUS = null;
function viewNotes3(arg) {
  const [k0, ex0] = String(arg || '').split(':');
  const k = k0 === 'mine' ? 'mine' : k0 === 'crew' && hasCrew() ? 'crew' : (hasCrew() ? 'crew' : 'mine');
  const hidden = LS.get('notes.hidden.' + cfg.me, []);
  const lib = st().lib || {}, exName = id => (lib[id] && lib[id].name) || (st().exInfo[id] || {}).name || 'Übung';
  let list = liveNotes().filter(n => !hidden.includes(n.id) && (k === 'crew' ? n.scope === 'crew' && n.crew_id === CREW.id : n.scope === 'private' && n.user_id === cfg.me));
  const f = notesFilter3[k];
  let chips;
  if (k === 'crew') {
    const ppl = [cfg.me, ...(CREW.members || []).filter(p => p !== cfg.me)];
    chips = `<button class="dchip p" data-act="nfilt" data-k="crew" data-v="all" aria-pressed="${f === 'all'}">Alle</button>` + ppl.map(p => `<button class="dchip p" data-act="nfilt" data-k="crew" data-v="${esc(p)}" aria-pressed="${f === p}">${avatar(p, 24)}${p === cfg.me ? 'Ich' : nm(p)}</button>`).join('');
    if (f !== 'all') list = list.filter(n => n.user_id === f);
  } else {
    const days = pdays(cfg.me, 'mine'), pl = planOf(cfg.me, 'mine');
    chips = `<button class="dchip p" data-act="nfilt" data-k="mine" data-v="all" aria-pressed="${f === 'all'}">Alle</button>` + days.map(d => `<button class="dchip" data-act="nfilt" data-k="mine" data-v="${d}" aria-pressed="${f === d}"><i style="background:${TONE_HEX[DAY_TONE[d]]}"></i>${esc(dl(d, cfg.me, 'mine'))}</button>`).join('');
    if (f !== 'all' && pl[f]) { const ids = new Set(pl[f].exercises.map(x => x.id)); list = list.filter(n => ids.has(noteEx(n))); }
  }
  // Tag einer Übung im jeweiligen Plan, sonst der Tag der Notiz
  const pl = planOf(cfg.me, k), dayOf = (id, n) => PD(pl).find(d => pl[d].exercises.some(x => x.id === id)) || (DAYS.includes(n.day) ? n.day : 'A');
  const groups = new Map();
  list.slice().sort((a, b) => b.ts.localeCompare(a.ts)).forEach(n => { const id = noteEx(n); if (!groups.has(id)) groups.set(id, []); groups.get(id).push(n); });
  const focus = NOTE_FOCUS && NOTE_FOCUS.dim && NOTE_FOCUS.ex;
  const cards = [...groups.entries()].map(([id, ns]) => {
    const d = dayOf(id, ns[0]);
    return `<section class="card xcard${id === focus ? ' hl' : focus ? ' ndim' : ''}" id="nc-${esc(id)}"><div class="xh">${dayChip(d, cfg.me, '', k)}<b>${esc(exName(id))}</b></div><div class="n3"><div class="sec">${ns.map(n => noteItem(n, k === 'mine')).join('')}</div></div></section>`;
  }).join('');
  const n = k === 'crew' ? (CREW.members || []).length : 0;
  return `<h1 class="display" style="font-size:30px">Notizen</h1>
    <span class="eyebrow" style="margin-top:-6px;display:flex;gap:8px;align-items:center">${k === 'crew' ? ICON_CREW14 + ` Crew-Plan · ${n} ${n === 1 ? 'Person' : 'Personen'}` : ICON_LOCK14 + ' Mein Plan · nur für dich'}</span>
    <div class="dscroll${focus ? ' ndim' : ''}" style="margin-right:-16px"><div class="rowc" role="group" aria-label="${k === 'crew' ? 'Nach Buddy filtern' : 'Nach Tag filtern'}">${chips}</div></div>
    ${cards || `<section class="card"><div class="empty">${k === 'crew' ? 'Noch keine Crew-Notizen. Notizen schreibst du im Training unter jeder Übung.' : 'Noch keine privaten Notizen. Notizen schreibst du im Training unter jeder Übung.'}</div></section>`}`;
}
function noteFocusEnd() { if (!NOTE_FOCUS || !NOTE_FOCUS.dim) return; NOTE_FOCUS.dim = false; document.querySelectorAll('.ndim').forEach(el => el.classList.remove('ndim')); document.querySelectorAll('.xcard.hl').forEach(el => el.classList.remove('hl')); }

/* ======================= Buddies und Crew (ab 3.0) =======================
   Freunde über die GymBuddy-ID (Suche oder QR-Code), Anfragen annehmen oder ablehnen.
   Eine Crew pro Person, höchstens 6. Der Crew-Chef lädt Freunde ein, benennt um und entfernt Mitglieder. */
const CREW_MAX = 6;
let SOCIAL = (() => { const v = LS.get('social', null); return v && typeof v === 'object' ? v : { incoming: [], outgoing: [], invites: [], crewInvites: [], crewMeta: null }; })();
const BUD = { q: '', found: null, msg: '', busy: false };
const isOwner = () => hasCrew() && CREW.owner === cfg.me;
const crewMates = () => (hasCrew() ? (CREW.members || []).filter(p => p !== cfg.me) : []);
const friendsList = () => Object.values(PROFILES).filter(p => p.friend && p.id !== cfg.me).map(p => p.id);
async function loadSocial(fr) {
  const me = cfg.me;
  const pend = (fr || []).filter(f => f.status === 'pending');
  const inv = await sb.from('crew_invites').select('crew_id,user_id,invited_by,created_at');
  const invites = (inv.data || []).filter(i => i.user_id === me);
  let crews = [];
  if (invites.length) { const r = await sb.from('crews').select('id,name,owner').in('id', invites.map(i => i.crew_id)); crews = r.data || []; }
  let crewMeta = null;
  if (hasCrew()) { const r = await sb.from('crews').select('id,name,created_at,owner').eq('id', CREW.id).maybeSingle(); crewMeta = r.data || null; }
  SOCIAL = {
    incoming: pend.filter(f => f.requested_by !== me).map(f => (f.a === me ? f.b : f.a)),
    outgoing: pend.filter(f => f.requested_by === me).map(f => (f.a === me ? f.b : f.a)),
    invites: invites.map(i => ({ crew: i.crew_id, by: i.invited_by, name: (crews.find(c => c.id === i.crew_id) || {}).name || 'Crew' })),
    crewInvites: (inv.data || []).filter(i => hasCrew() && i.crew_id === CREW.id).map(i => i.user_id),
    crewMeta
  };
  LS.set('social', SOCIAL);
}
const socialCount = () => (SOCIAL.incoming || []).length + (SOCIAL.invites || []).length;
// Datenbank-Aufruf mit Rückmeldung; danach Personen neu laden
async function rpcDo(fn, args, ok) {
  const r = await sb.rpc(fn, args || {});
  if (r.error) { const m = sbErr(r.error); toast(m.code === 'network' ? 'Keine Verbindung. Bitte später noch einmal.' : (m.msg || 'Das hat nicht geklappt.').replace(/^.*?: /, '')); return null; }
  if (ok) toast(ok);
  await sync({ quiet: true }); render();
  return r.data === null || r.data === undefined || r.data === '' ? true : r.data;   // Funktionen ohne Rückgabe: erfolgreich
}
async function buddySearch(code) {
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  BUD.q = c; BUD.found = null; BUD.msg = '';
  if (c.length < 8) { budRefresh(); return; }
  BUD.busy = true; budRefresh();
  const r = await sb.rpc('find_buddy', { code: c });
  BUD.busy = false;
  if (r.error) BUD.msg = sbErr(r.error).code === 'network' ? 'Keine Verbindung.' : (sbErr(r.error).msg || 'Suche nicht möglich.');
  else if (!(r.data || []).length) BUD.msg = c === (PROFILES[cfg.me] || {}).buddy_id ? 'Das ist deine eigene ID.' : 'Niemand mit dieser ID gefunden.';
  else BUD.found = r.data[0];
  budRefresh();
}
function budState(id) {
  if (!id) return '';
  if (PROFILES[id] && PROFILES[id].friend) return 'friend';
  if ((SOCIAL.outgoing || []).includes(id)) return 'sent';
  if ((SOCIAL.incoming || []).includes(id)) return 'incoming';
  return '';
}
const iniAv = (name, size, seed) => `<span class="av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px;background:${AV_FILL[avIdx(seed || name)]}" aria-hidden="true">${esc((String(name || '?')[0] || '?').toUpperCase())}</span>`;
// Ergebnis der Suche: wird beim Tippen direkt ausgetauscht, damit das Eingabefeld den Fokus behält
function budResultHTML() {
  const f = BUD.found, stt = f ? budState(f.id) : '';
  const lbl = { friend: 'Befreundet', sent: 'Angefragt', incoming: 'Annehmen', '': 'Anfrage senden' }[stt];
  return `<span class="small muted">${BUD.busy ? 'Suche …' : BUD.msg ? esc(BUD.msg) : 'Die ID steht im Profil deines Buddys unter seinem Namen.'}</span>
      ${f ? `<div class="glass" style="border-radius:16px;padding:12px;display:flex;align-items:center;gap:12px">${iniAv(f.name, 44, f.id)}
        <span style="flex:1;display:flex;flex-direction:column"><b>${esc(f.name)}</b><span class="mono small muted">#${esc(f.buddy_id)}</span></span>
        <button class="btn primary" data-act="bud-send" data-id="${esc(f.id)}" ${stt === 'friend' || stt === 'sent' ? 'disabled' : ''} style="width:auto;min-height:40px;padding:0 14px;font-size:14px">${lbl}</button></div>` : ''}`;
}
function budRefresh() { const el = $('#bud-res'); if (el) el.innerHTML = budResultHTML(); else safeRender(); }
function viewBuddies() {
  const search = `<section class="card glass" style="gap:10px">
      <label for="bud-q" class="eyebrow">GymBuddy suchen</label>
      <div style="display:flex;gap:8px"><div style="flex:1;position:relative"><span style="position:absolute;left:14px;top:50%;transform:translateY(-50%);opacity:.6;display:flex;pointer-events:none">${ICON.search.replace('<svg ', '<svg width="18" height="18" ')}</span>
        <input id="bud-q" class="inp mono srch" value="${esc(BUD.q)}" placeholder="ID eingeben" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="9" style="padding-left:42px;letter-spacing:.08em;font-size:17px"></div>
        <a class="iconbtn glass" href="#scanner" aria-label="QR-Code scannen" style="width:52px;height:52px;border-radius:14px">${ICON.qr}</a></div>
      <div id="bud-res" style="display:flex;flex-direction:column;gap:10px">${budResultHTML()}</div>
    </section>`;
  const reqs = (SOCIAL.incoming || []).map(id => `<div class="brow">${avatar(id, 40)}<span class="bname"><b>${nm(id)}</b><span class="small muted">möchte dein Gym Buddy sein</span></span>
      <button class="btn small primary" data-act="bud-accept" data-id="${esc(id)}">Annehmen</button><button class="btn small ghost" data-act="bud-decline" data-id="${esc(id)}" aria-label="Ablehnen">${ICON.x}</button></div>`).join('');
  const cinv = (SOCIAL.invites || []).map(i => `<div class="brow">${iniAv(i.name, 40, i.crew)}<span class="bname"><b>${esc(i.name)}</b><span class="small muted">${nm(i.by)} lädt dich in die Crew ein</span></span>
      <button class="btn small primary" data-act="crew-join" data-id="${esc(i.crew)}">Beitreten</button><button class="btn small ghost" data-act="crew-inv-no" data-id="${esc(i.crew)}" aria-label="Ablehnen">${ICON.x}</button></div>`).join('');
  const out = (SOCIAL.outgoing || []).map(id => `<div class="brow">${avatar(id, 40)}<span class="bname"><b>${nm(id)}</b><span class="small muted">Anfrage gesendet</span></span><button class="btn small ghost" data-act="bud-cancel" data-id="${esc(id)}">Zurückziehen</button></div>`).join('');
  const n = hasCrew() ? (CREW.members || []).length : 0;
  const crew = hasCrew() ? `<section class="card glass" style="gap:14px">
      <a href="#crew" style="display:flex;align-items:center;gap:12px;text-decoration:none;color:var(--fg)">${avatar(crewKey(), 48)}
        <span style="flex:1;display:flex;flex-direction:column"><b style="font-size:17px">${esc(CREW.name)}</b><span class="small muted">${n} von ${CREW_MAX}${isOwner() ? ' · du bist Crew-Chef' : ''}</span></span>
        <span class="iconbtn glass" aria-hidden="true">${ICON.right}</span></a>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">
        <a class="btn glass" href="#chat:${encodeURIComponent(crewKey())}" style="min-height:44px;font-size:14px;padding:0 6px;white-space:nowrap">Crew-Chat</a>
        <a class="btn glass" href="#plan" data-act="goto-crewplan" style="min-height:44px;font-size:14px;padding:0 6px;white-space:nowrap">Crew-Plan</a>
        <button class="btn glass" data-act="crew-invite" style="min-height:44px;font-size:14px;padding:0 6px;white-space:nowrap" ${isOwner() && n < CREW_MAX ? '' : 'disabled'}>Einladen</button></div></section>`
    : `<section class="card nocrew"><h2>Du bist noch in keiner Crew</h2><p>Gründe eine mit deinen Buddies und trainiert nach einem gemeinsamen Plan.</p><a class="btn primary" href="#crew" style="width:100%">${ICON_CREW14.replace(/14/g, '20')}Crew gründen</a></section>`;
  const fl = friendsList().sort((a, b) => pname(a).localeCompare(pname(b), 'de'));
  const frows = fl.map((id, i) => { const x = flameStats(id), g = x.goal, ap = pauseOn(id, todayStr());
    return `<a class="brow" href="#profil:${encodeURIComponent(id)}" style="${i < fl.length - 1 ? 'border-bottom:1px solid rgba(255,255,255,.12)' : ''}">${avatar(id, 40)}<span class="bname"><b>${nm(id)}</b><span class="small muted">${ap ? `Pause bis ${pzDate(ap.to)}` : `${x.week.length} von ${g} diese Woche`}${crewMates().includes(id) ? ' · Crew' : ''}</span></span><span class="fl-n" aria-label="${x.streak} Wochen Streak">${flameImg(id)}<b>${x.streak}</b></span></a>`; }).join('');
  return `${search}
    ${reqs || cinv ? `<div class="sec-title"><h2>Anfragen</h2></div><section class="card glass" style="padding:4px 16px;gap:0">${cinv}${reqs}</section>` : ''}
    <div class="sec-title"><h2>Crew</h2></div>${crew}
    <div class="sec-title"><h2>Freunde <span class="mono muted" style="font-size:13px;font-weight:500">${fl.length}</span></h2></div>
    ${fl.length ? `<section class="card glass" style="padding:4px 16px;gap:0">${frows}</section>` : `<section class="card"><div class="empty">Noch keine Gym Buddys. Suche nach einer ID oder scanne den QR-Code im Profil deines Buddys.</div></section>`}
    ${out ? `<div class="sec-title"><h2>Gesendet</h2></div><section class="card glass" style="padding:4px 16px;gap:0">${out}</section>` : ''}`;
}
// Wer neu in eine Crew kommt, übernimmt den Crew-Plan des Crew-Chefs (sonst stünden alle alten Änderungen in der Glocke)
function adoptCrewPlan() {
  if (!hasCrew() || CREW.owner === cfg.me) return;
  const s = st(), from = s.plans[CREW.owner], mine = s.plans[cfg.me]; if (!from || !PD(from).length) return;
  PD(from).forEach(d => { if (!mine[d] || sharedDiff(mine[d], from[d]).length) addEvent('plan_change', { day: d, title: from[d].title, short: from[d].short, exercises: clone(from[d].exercises).map(x => ({ ...x, personal: false })), changes: [], v2: true, adopt: true }, `Crew-Plan übernommen: ${from[d].short}`); });
  PD(mine).forEach(d => { if (!from[d]) addEvent('plan_change', { day: d, deleted: true, short: mine[d].short, title: mine[d].title, adopt: true }, `Crew-Plan übernommen: ${mine[d].short} entfällt`); });
}
/* ---------- Crew-Info ---------- */
let CREWV = { edit: false, invite: false, leave: false, rm: null, name: '' };
function viewCrew() {
  if (!hasCrew()) return `<h1 class="display" style="font-size:30px">Crew gründen</h1>
    <p class="muted" style="margin:0">Mit einer Crew trainiert ihr nach einem gemeinsamen Plan, teilt Notizen und habt einen Crew-Chat. Bis zu ${CREW_MAX} Personen.</p>
    <section class="card form"><label>Name der Crew<input class="inp" id="crew-name" maxlength="24" placeholder="z. B. Eisenfamilie" value="${esc(CREWV.name)}" autocomplete="off"></label>
      <div class="err" id="crew-err" hidden></div><button class="btn primary" data-act="crew-create">Crew gründen</button></section>
    <p class="small muted" style="margin:0 2px">Danach lädst du Freunde ein. Dein Plan wird zum Crew-Plan, „Mein Plan“ bleibt nur für dich.</p>`;
  const meta = SOCIAL.crewMeta, mem = CREW.members || [], own = isOwner();
  const rows = mem.map((id, i) => `<div style="display:flex;align-items:center;gap:12px;min-height:60px;${i < mem.length - 1 ? 'border-bottom:1px solid rgba(255,255,255,.12)' : ''}">${avatar(id, 40)}
      <span style="flex:1;display:flex;flex-direction:column"><b style="${id === cfg.me ? '' : `color:${nameColor(id)}`}">${id === cfg.me ? 'Du' : nm(id)}</b><span class="small muted">${id === CREW.owner ? 'Crew-Chef' : 'Mitglied'}</span></span>
      ${own && id !== cfg.me ? (CREWV.rm === id ? `<button class="btn small danger" data-act="crew-rm-yes" data-id="${esc(id)}">Entfernen</button><button class="btn small ghost" data-act="crew-rm-no">Nein</button>` : `<button class="btn small ghost" data-act="crew-rm" data-id="${esc(id)}">Entfernen</button>`) : ''}</div>`).join('');
  const pendingInv = (SOCIAL.crewInvites || []).filter(id => !mem.includes(id));
  const cands = friendsList().filter(id => !mem.includes(id) && !pendingInv.includes(id));
  return `<div class="pf" style="position:relative"><div class="pf-ring">${avatar(crewKey(), 114)}${own ? `<label class="pf-cam" aria-label="Crew-Bild ändern">${ICON.cam.replace('width="22" height="22"', 'width="20" height="20"')}<input type="file" id="av-file-crew" accept="image/*" hidden></label>` : ''}</div>
      ${CREWV.edit ? `<label style="width:100%"><input class="inp" id="crew-rename" value="${esc(CREW.name)}" maxlength="24" aria-label="Crew-Name" style="text-align:center;font-family:var(--display);font-weight:800;font-size:24px"></label><button class="lnk" data-act="crew-rename">Fertig</button>`
        : `<button ${own ? 'data-act="crew-edit"' : 'disabled'} style="background:none;border:0;color:#fff;display:flex;align-items:center;gap:10px;cursor:${own ? 'pointer' : 'default'};padding:0" aria-label="Crew-Namen ändern"><h1 class="display" style="font-size:36px">${esc(CREW.name)}</h1>${own ? ICON.pen.replace(/20/g, '18') : ''}</button>`}
      <span class="mono small" style="color:#fff">Crew · ${mem.length} von ${CREW_MAX}${meta && meta.created_at ? ' · gegründet ' + new Date(meta.created_at).toLocaleDateString('de-DE') : ''}</span>
      <span class="lockline" style="margin-top:-2px">${ICON.lock.replace('width="22" height="22"', 'width="12" height="12"')}Chat Ende-zu-Ende verschlüsselt · ${CHAT_DAYS} Tage</span></div>
    <div class="sec-title"><h2>Mitglieder</h2><span class="mono muted small">${mem.length} / ${CREW_MAX}</span></div>
    <section class="card glass" style="padding:4px 16px;gap:0">${rows}</section>
    <span class="small muted" style="margin:0 2px">Die Namensfarbe ist die Chat-Farbe jedes Mitglieds.</span>
    ${pendingInv.length ? `<div class="sec-title"><h2>Eingeladen</h2></div><section class="card glass" style="padding:4px 16px;gap:0">${pendingInv.map(id => `<div class="brow">${avatar(id, 36)}<span class="bname"><b>${nm(id)}</b><span class="small muted">wartet auf Antwort</span></span></div>`).join('')}</section>` : ''}
    ${own && mem.length < CREW_MAX ? (CREWV.invite ? `<section class="card" style="gap:10px"><b>Buddy einladen</b>${cands.length ? cands.map(id => `<div class="brow">${avatar(id, 36)}<span class="bname"><b>${nm(id)}</b></span><button class="btn small primary" data-act="crew-invite-yes" data-id="${esc(id)}">Einladen</button></div>`).join('') : '<span class="small muted">Alle deine Freunde sind schon in der Crew oder eingeladen. Weitere Buddys findest du über ihre ID.</span>'}<button class="btn small ghost" data-act="crew-invite-no">Schließen</button></section>`
      : `<button class="btn glass" data-act="crew-invite">Buddy einladen</button>`) : ''}
    ${CREWV.leave ? `<section class="card"><b>Crew wirklich verlassen?</b><span class="small muted">Deine Crew-Notizen bleiben in der Crew, du bekommst sie als private Notizen mit. Genutzte eigene Übungen der Crew bleiben für dich nutzbar.${own && mem.length > 1 ? ' Die Chef-Rolle geht an das älteste Mitglied.' : ''}</span>
        <div class="btnrow"><button class="btn small danger" data-act="crew-leave-yes">Verlassen</button><button class="btn small ghost" data-act="crew-leave-no">Abbrechen</button></div></section>`
      : `<button class="btn ghost danger-t" data-act="crew-leave" style="border-color:var(--danger)">Crew verlassen</button>`}`;
}
/* ---------- Buddy-Menü im Profil: entfernen, blockieren, melden ---------- */
function buddyMenu(p, mode) {
  const sameCrew = crewMates().includes(p);
  if (mode === 'block') {
    sheet(`<h2>${nm(p)} blockieren?</h2><p class="muted" style="margin:0">Ihr seht gegenseitig nichts mehr voneinander: Trainings, Notizen, Chat, Spots und Flammen. ${nm(p)} erfährt nicht, dass du blockiert hast.</p>
      ${sameCrew ? `<div class="notice card"><b>Ihr seid in derselben Crew.</b><span class="small">${isOwner() ? `Wenn du blockierst, wird ${nm(p)} aus der Crew entfernt.` : 'Wenn du blockierst, verlässt du die Crew.'}</span></div>` : ''}
      <div class="btnrow col"><button class="btn danger" data-act="bud-block-yes" data-id="${esc(p)}">Blockieren</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`); return;
  }
  if (mode === 'remove') {
    sheet(`<h2>${nm(p)} entfernen?</h2><p class="muted" style="margin:0">Ihr seid dann keine Gym Buddys mehr und seht eure Trainings nicht mehr.${sameCrew ? ' In der Crew bleibt ihr beide.' : ''}</p>
      <div class="btnrow col"><button class="btn danger" data-act="bud-remove-yes" data-id="${esc(p)}">Entfernen</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`); return;
  }
  if (mode === 'report') {
    sheet(`<h2>${nm(p)} melden</h2><span class="eyebrow">Warum?</span>
      <div class="pick col" role="radiogroup">${['Unangemessener Name oder Bild', 'Belästigung', 'Spam oder Betrug', 'Etwas anderes'].map((r, i) => `<label class="chk"><input type="radio" name="rep-why" value="${esc(r)}" ${i === 0 ? 'checked' : ''}><span>${esc(r)}</span></label>`).join('')}</div>
      <label class="chk"><input type="checkbox" id="rep-block"><span>${nm(p)} zusätzlich blockieren</span></label>
      <span class="small muted">${nm(p)} erfährt nicht, wer gemeldet hat.</span>
      <div class="btnrow col"><button class="btn danger" data-act="bud-report-yes" data-id="${esc(p)}">Melden</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`); return;
  }
  sheet(`<h2>${nm(p)}</h2><div class="cm-acts" style="width:100%">
      <button type="button" data-act="chat-open" data-p="${esc(p)}">Nachricht schreiben${ICON.chat.replace('width="20" height="20"', 'width="18" height="18"')}</button>
      ${PROFILES[p] && PROFILES[p].friend ? `<button type="button" data-act="bud-remove" data-id="${esc(p)}">Als Buddy entfernen${ICON.x}</button>` : ''}
      <button type="button" class="danger-t" data-act="bud-block" data-id="${esc(p)}">Blockieren</button>
      <button type="button" class="danger-t" data-act="bud-report" data-id="${esc(p)}">Melden</button></div>
    <button class="btn ghost" data-act="mclose">Schließen</button>`);
}
/* ---------- QR-Code: eigene ID zeigen, Code eines Buddys scannen ---------- */
function qrSvg(text, px = 220) {
  if (typeof qrcode !== 'function') return '';
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(), m = 2, s = n + m * 2;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg width="${px}" height="${px}" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges" role="img" aria-label="QR-Code"><rect width="${s}" height="${s}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
const buddyLink = id => `BUILT:${id}`;
function idSheet() {
  const id = (PROFILES[cfg.me] || {}).buddy_id || '';
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg" style="background:rgba(0,0,0,.92)"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="qr-t" style="align-items:center;text-align:center;gap:18px;background:transparent;border:0">
    <div style="align-self:stretch;display:flex;justify-content:flex-end"><button class="iconbtn glass" data-act="mclose" aria-label="Schließen">${ICON.x}</button></div>
    <h1 class="display" id="qr-t" style="font-size:30px;align-self:flex-start;text-align:left;margin:0">Deine<br>GymBuddy-ID</h1>
    <div style="padding:14px;border-radius:22px;background:#fff">${qrSvg(buddyLink(id), 220)}</div>
    <button class="mono" data-act="acct-copy" style="font-size:24px;font-weight:700;letter-spacing:.1em;padding:12px 26px;border-radius:14px;background:rgba(255,255,255,.08);border:1px solid var(--gline);color:#fff;cursor:pointer" aria-label="ID kopieren">#${esc(id)}</button>
    <p class="muted" style="margin:0;max-width:280px">Lass deinen Buddy diesen Code in BUILT scannen.</p>
    <a class="btn glass" href="#scanner" data-act="mclose" style="align-self:stretch">Code eines Buddys scannen</a>
  </div></div>`;
}
const SCAN = { stream: null, raf: 0, found: null, err: '', busy: false };
function loadScript(src) { return new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
function viewScanner() {
  const f = SCAN.found, stt = f ? budState(f.id) : '';
  return `<div class="scan">
    <div class="head"><a class="iconbtn glass" href="#buddies" aria-label="Schließen">${ICON.x}</a><span style="flex:1;text-align:center;font-weight:600">Buddy-Code scannen</span><span style="width:44px"></span></div>
    <div class="scan-c"><div class="scan-f"><video id="scan-v" playsinline muted></video><i class="c1"></i><i class="c2"></i><i class="c3"></i><i class="c4"></i><span class="scan-l"></span></div>
      <p style="margin:0;text-align:center;max-width:260px;font-weight:500">${SCAN.err ? esc(SCAN.err) : 'Halte die Kamera auf den QR-Code im Profil deines Buddys.'}</p></div>
    <div style="padding:0 16px calc(24px + var(--sab, 0px))">
      ${f ? `<div class="card glass" style="background:rgba(20,20,22,.85)"><span class="eyebrow">Erkannt</span>
        <div style="display:flex;align-items:center;gap:12px">${iniAv(f.name, 48, f.id)}<span style="flex:1;display:flex;flex-direction:column"><b style="font-size:17px">${esc(f.name)}</b><span class="mono small muted">#${esc(f.buddy_id)}</span></span></div>
        <button class="btn primary" data-act="bud-send" data-id="${esc(f.id)}" ${stt === 'friend' || stt === 'sent' ? 'disabled' : ''}>${{ friend: 'Schon befreundet', sent: 'Angefragt', incoming: 'Annehmen', '': 'Anfrage senden' }[stt]}</button></div>` : ''}
      <p class="small muted" style="text-align:center;margin:12px 0 0">Kein QR-Code zur Hand? <a href="#buddies" data-act="scan-type">ID eintippen</a></p></div>
  </div>`;
}
async function startScan() {
  SCAN.found = null; SCAN.err = '';
  try {
    await loadScript('vendor/jsqr-1.4.0.js');
    SCAN.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    const v = $('#scan-v'); if (!v) return stopScan();
    v.srcObject = SCAN.stream; await v.play();
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (view !== 'scanner' || !SCAN.stream) return;
      if (v.videoWidth && !SCAN.busy) {
        const w = 360, h = Math.round(v.videoHeight * w / v.videoWidth); cv.width = w; cv.height = h; cx.drawImage(v, 0, 0, w, h);
        const r = window.jsQR(cx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        const m = r && /^BUILT:([A-Z0-9]{8})$/i.exec(r.data.trim());
        if (m && (!SCAN.found || SCAN.found.buddy_id !== m[1].toUpperCase())) {
          SCAN.busy = true;
          const q = await sb.rpc('find_buddy', { code: m[1] });
          SCAN.busy = false;
          if (!q.error && q.data && q.data.length) { SCAN.found = q.data[0]; if (navigator.vibrate) navigator.vibrate(10); render(); return; }
        }
      }
      SCAN.raf = requestAnimationFrame(tick);
    };
    tick();
  } catch (e) { SCAN.err = 'Kamera nicht verfügbar. Erlaube den Kamerazugriff oder tippe die ID ein.'; render(); }
}
function stopScan() { cancelAnimationFrame(SCAN.raf); if (SCAN.stream) SCAN.stream.getTracks().forEach(t => t.stop()); SCAN.stream = null; }
/* ---------- 3.10: Ziel ---------- */
let AIMSEL = '';
function aimSheet() {
  sheet(`<h2>Dein Ziel</h2><p class="muted" style="margin:-6px 0 0">Gilt ab deinem nächsten Training. Dein Verlauf bleibt, wie er ist.</p>
    <div class="aim" role="radiogroup" aria-label="Dein Ziel">${AIM_KEYS.map(k => `<button type="button" role="radio" aria-checked="${k === AIMSEL}" class="aimb${k === AIMSEL ? ' on' : ''}" data-act="aim-pick" data-v="${k}"><span class="ai">${AIM_ICON[k]}</span><span class="t"><b>${AIM_NAME[k]}</b><span class="small muted">${AIM_DESC[k]}</span></span></button>`).join('')}</div>
    <div class="btnrow col"><button class="btn primary" data-act="aim-save">Speichern</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`);
}
/* ---------- Wochenziel ---------- */
// Ziel einer Woche: ab dem Montag, ab dem eine Änderung gilt, das neue Ziel
function weekGoal(p, weekTs) {
  const pr = PROFILES[p] || {}, base = Math.min(6, Math.max(1, int(pr.week_goal) || 3));
  if (pr.week_goal_next && pr.week_goal_from) { const from = new Date(pr.week_goal_from + 'T00:00:00').getTime(); if ((weekTs ?? weekOf(Date.now())) >= from) return int(pr.week_goal_next) || base; }
  return base;
}
function goalSheet() {
  const pr = PROFILES[cfg.me] || {}, cur = weekGoal(cfg.me), nxt = pr.week_goal_next && pr.week_goal_from && new Date(pr.week_goal_from) > new Date() ? int(pr.week_goal_next) : cur;
  const mon = new Date(weekOf(Date.now()) + 7 * 864e5);
  sheet(`<h2>Wochenziel</h2><p class="muted" style="margin:0">Wie oft willst du pro Woche trainieren?</p>
    <div class="wz" role="radiogroup" aria-label="Trainings pro Woche">${[1, 2, 3, 4, 5, 6].map(n => `<button type="button" class="wzb ${n === nxt ? 'on' : ''}" role="radio" data-act="goal-pick" data-v="${n}" aria-checked="${n === nxt}">${n}</button>`).join('')}</div>
    <span class="small muted" id="goal-hint">Gilt ab Montag, ${mon.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} Diese Woche zählt noch dein bisheriges Ziel (${cur}).</span>
    <div class="btnrow col"><button class="btn primary" data-act="goal-save" data-v="${nxt}">Speichern</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`);
}

/* ======================= Datenschutz, Daten, Feedback (ab 3.0) =======================
   Einwilligungen stehen in „consents“ (jede Änderung ein neuer Eintrag, der letzte gilt).
   Gesundheitsdaten (Körpergewicht, Vault-Bilder) erst nach eigener Einwilligung. Statistik nur mit Zustimmung. */
const LEGAL = {   // Angaben für Impressum und Datenschutz
  name: 'Immanuel Kalis', street: 'Schulstraße 20G', city: '21465 Reinbek', mail: 'kontakt@builtapp.de', report: 'kontakt@builtapp.de', phone: '0152 27938278'
};
const CONSENT_V = '3.0';
let CONSENTS = (() => { const v = LS.get('consents', null); return v && typeof v === 'object' ? v : {}; })();
const hasConsent = k => CONSENTS[k] === true;
async function loadConsents() {
  const r = await sb.from('consents').select('kind,granted,created_at').order('created_at', { ascending: true });
  if (r.error) return;
  const m = {}; (r.data || []).forEach(c => { m[c.kind] = !!c.granted; });
  CONSENTS = m; LS.set('consents', CONSENTS);
}
async function setConsent(kind, granted) {
  const r = await sb.from('consents').insert({ kind, version: CONSENT_V, granted });
  if (r.error) { toast('Speichern hat nicht geklappt. Bitte später noch einmal.'); return false; }
  CONSENTS[kind] = granted; LS.set('consents', CONSENTS); return true;
}
// Einwilligung für Gesundheitsdaten, einmalig vor dem ersten Eintrag
// 3.6: Einwilligung Gesundheitsdaten – nur Zustimmen oder Ablehnen, danach Info, was geht bzw. gesperrt ist
const healthDeclined = () => CONSENTS.health === false;
const HEALTH_KINDS = {
  vault: { h: 'Fortschrittsbilder speichern?', p: 'Fortschrittsbilder zeigen deinen Körper und gelten deshalb als Gesundheitsdaten. Wir speichern sie nur, wenn du ausdrücklich zustimmst.',
    dots: ['Verschlüsselt gespeichert in der EU (Frankfurt).', 'Verschlüsselt mit deinem persönlichen Code. Nur du kannst sie sehen.', 'Jederzeit widerrufbar. Dabei werden die Bilder gelöscht.'],
    more: 'Dieselbe Einwilligung gilt für dein Körpergewicht.', go: 'Bild hinzufügen' },
  bw: { h: 'Körpergewicht speichern?', p: 'Dein Körpergewicht gilt als Gesundheitsdatum. Wir speichern es deshalb nur, wenn du ausdrücklich zustimmst.',
    dots: ['Standardmäßig <b>privat</b>. Freunde sehen es nur, wenn du es unter „Privatsphäre“ freigibst.', 'Gespeichert in der EU (Frankfurt), nur für deinen Verlauf.', 'Jederzeit widerrufbar. Dabei kannst du alle bisherigen Einträge löschen.'],
    more: 'Dieselbe Einwilligung gilt für Fortschrittsbilder im Vault.', go: 'Gewicht speichern' },
  pause: { h: 'Grund speichern?', p: '„Krank“ und „Verletzt“ gelten als Gesundheitsangaben. Wir speichern sie deshalb nur, wenn du ausdrücklich zustimmst.',
    dots: ['Den Grund siehst <b>nur du</b>. Deine Buddys sehen höchstens „Pause“, und auch das nur, wenn du es teilst.', 'Gespeichert in der EU (Frankfurt).', 'Jederzeit widerrufbar. Dabei werden die Gründe gelöscht, die Pausen bleiben.'],
    more: 'Dieselbe Einwilligung gilt für dein Körpergewicht und Fortschrittsbilder im Vault.', go: 'Pause speichern' },
  general: { h: 'Gesundheitsdaten freigeben?', p: 'Körpergewicht und Fortschrittsbilder gelten als Gesundheitsdaten. Wir speichern sie nur, wenn du ausdrücklich zustimmst.',
    dots: ['Gespeichert in der EU (Frankfurt).', 'Fortschrittsbilder verschlüsselt mit deinem persönlichen Code.', 'Jederzeit widerrufbar.'], more: '', go: 'Fertig' }
};
let HEALTH_KIND = 'general';
function healthSheet(then, kind = 'bw') {
  HEALTH_NEXT = then; HEALTH_KIND = HEALTH_KINDS[kind] ? kind : 'general';
  const k = HEALTH_KINDS[HEALTH_KIND];
  sheet(`<span class="eyebrow">Gesundheitsdaten · einmalig</span><h2>${k.h}</h2>
    <p class="muted" style="margin:0">${k.p}</p>
    <ul class="dots">${k.dots.map(d => `<li>${d}</li>`).join('')}</ul>
    <span class="small muted">${k.more ? k.more + ' ' : ''}Mehr in der <a href="#rechtliches:datenschutz" data-act="mclose">Datenschutzerklärung</a>.</span>
    <div class="btnrow col"><button class="btn primary" data-act="health-yes">Zustimmen</button><button class="btn ghost" data-act="health-no">Ablehnen</button></div>`);
}
function healthOkSheet() {
  sheet(`<span class="eyebrow">Freigegeben</span><h2>Das geht jetzt</h2>
    <ul class="dots"><li>Fortschrittsbilder verschlüsselt im Vault speichern</li><li>Dein Körpergewicht eintragen und den Verlauf sehen</li><li>Körpergewicht auf Wunsch mit deinen Buddys teilen</li></ul>
    <span class="small muted">Widerrufen kannst du jederzeit unter Einstellungen → Privatsphäre.</span>
    <div class="btnrow col"><button class="btn primary" data-act="health-go">${HEALTH_KINDS[HEALTH_KIND].go}</button></div>`);
}
function healthNoSheet() {
  sheet(`<span class="eyebrow">Nicht freigegeben</span><h2>Bis zur Freigabe gesperrt</h2>
    <ul class="dots"><li>Vault mit deinen Fortschrittsbildern</li><li>Körpergewicht eintragen</li></ul>
    <p class="muted" style="margin:0">Alles andere läuft wie gewohnt: Training, Plan, Crew, Chat und Spots.</p>
    <span class="small muted">Freigeben kannst du jederzeit unter Einstellungen → Privatsphäre oder über die Vault-Karte im Profil.</span>
    <div class="btnrow col"><button class="btn primary" data-act="health-nook">Verstanden</button></div>`);
}
let HEALTH_NEXT = null;
function healthWithdrawSheet() {
  sheet(`<h2>Einwilligung widerrufen?</h2><p class="muted" style="margin:0">Körpergewicht und Vault-Bilder werden nicht mehr gespeichert. Was soll mit den bisherigen Einträgen passieren?</p>
    <div class="btnrow col"><button class="btn danger" data-act="health-del">Widerrufen und alles löschen</button><button class="btn" data-act="health-keep">Widerrufen, Einträge behalten</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`);
}
async function healthDeleteAll() {
  closeModal();
  const r = await sb.rpc('delete_health_data');
  if (r.error) { toast('Löschen hat nicht geklappt. Bitte später noch einmal.'); return; }
  CONSENTS.health = false; LS.set('consents', CONSENTS);
  for (const x of await IDB.all(cfg.me)) await IDB.del(x.id);
  ['vault.', 'vault.tok.', 'vault.cloud.', 'vault.tomb.'].forEach(k => localStorage.removeItem('hb.' + k + cfg.me));
  lockVault();
  events = events.filter(e => !(e.person === cfg.me && e.type === 'bodyweight')); pending = pending.filter(e => e.type !== 'bodyweight');
  [...events, ...pending].forEach(e => { if (e.person === cfg.me && e.type === 'pause' && e.data && (e.data.reason === 'krank' || e.data.reason === 'verletzt')) delete e.data.reason; });
  saveLog(); invalidate();
  toast('Widerrufen. Körpergewicht und Vault-Bilder sind gelöscht.'); render();
}
// Nutzungsstatistik: einmal fragen, nur mitzählen, welche Bereiche genutzt werden
function statsSheet() {
  LS.set('stats.asked', true);
  sheet(`<h2>Hilf mit, BUILT besser zu machen</h2><p class="muted" style="margin:0">Darf die App ohne deinen Namen mitzählen, welche Bereiche ihr nutzt? Das hilft zu entscheiden, was als Nächstes verbessert wird.</p>
    <div class="card" style="gap:6px"><span class="eyebrow">Gezählt wird</span><span class="small">Welche Screens und Funktionen genutzt werden, App-Version, Gerätetyp, Tag. Dazu eine zufällige Kennung dieses Geräts, nicht mit deinem Konto gespeichert.</span>
      <span class="eyebrow" style="margin-top:6px">Nie</span><span class="small">Namen, Gewichte, Trainingsinhalte, Chats, Spots, Bilder. Keine fremden Dienste, die Daten bleiben in Frankfurt und werden nach 90 Tagen gelöscht.</span></div>
    <div class="btnrow"><button class="btn ghost" data-act="stats-no">Nicht teilen</button><button class="btn primary" data-act="stats-yes">Teilen</button></div>
    <span class="small muted">Jederzeit änderbar unter Einstellungen → Privatsphäre.</span>`);
}
let USAGE_Q = [];
const usageId = () => { let v = LS.get('usage.id', ''); if (!v) { v = uid(); LS.set('usage.id', v); } return v; };
function trackView(name) { if (hasConsent('analytics') && name && !USAGE_Q.includes(name)) USAGE_Q.push(name); }
async function flushUsage() {
  if (!hasConsent('analytics') || !USAGE_Q.length || navigator.onLine === false) return;
  const day = todayStr(), sent = LS.get('usage.sent', {}), list = USAGE_Q.filter(n => sent[n] !== day); USAGE_Q = [];
  if (!list.length) return;
  const plat = /iPhone|iPad/.test(navigator.userAgent) ? 'iOS' : /Android/.test(navigator.userAgent) ? 'Android' : 'Web';
  const r = await sb.from('usage_events').insert(list.map(name => ({ anon_id: usageId(), name, app_version: APP_VERSION, platform: plat })));
  if (!r.error) { list.forEach(n => { sent[n] = day; }); LS.set('usage.sent', sent); }
}
/* ---------- Seiten ---------- */
function viewPrivacy() {
  const pr = PROFILES[cfg.me] || {};
  const rowS = (t, sub, v) => `<div class="row" style="min-height:64px"><span style="display:flex;flex-direction:column;gap:2px"><span>${t}</span><span class="small muted">${sub}</span></span><span class="v">${v}</span></div>`;
  return `<h1 class="display" style="font-size:30px">Privatsphäre</h1>
    <div class="secl">Deine Freunde und Crew sehen</div>
    <div class="rows glass">${rowS('Trainings, Rekorde, Flammen', 'Gehört zum Kern der App', 'immer')}${rowS('Profilbild und Name', 'Fremde sehen sie nur bei der Suche per ID', 'immer')}
      <label class="row tgl" style="cursor:pointer;min-height:64px"><span style="display:flex;flex-direction:column;gap:2px"><span>Körpergewicht</span><span class="small muted">${pr.share_weight ? 'Deine Buddys sehen es' : 'Nur du siehst es'}</span></span><input type="checkbox" role="switch" id="share-w" ${pr.share_weight ? 'checked' : ''}><i aria-hidden="true"></i></label>
      <label class="row tgl" style="cursor:pointer;min-height:64px"><span style="display:flex;flex-direction:column;gap:2px"><span>Pausen</span><span class="small muted">${pr.share_pause ? 'Deine Buddys sehen „Pause bis …“, nie den Grund' : 'Nur du siehst sie'}</span></span><input type="checkbox" role="switch" id="share-p" ${pr.share_pause ? 'checked' : ''}><i aria-hidden="true"></i></label></div>
    <span class="small muted" style="padding:0 4px">Chats, Spots und Vault sind Ende-zu-Ende-verschlüsselt. Nur du und die Empfänger können sie lesen, auch der Betreiber nicht.</span>
    <div class="secl">Einwilligungen</div>
    <div class="rows glass">
      <div class="row" style="min-height:64px"><span style="display:flex;flex-direction:column;gap:2px"><span>Gesundheitsdaten</span><span class="small muted">${hasConsent('health') ? 'Erteilt: Körpergewicht, Vault' : 'Nicht erteilt'}</span></span>${hasConsent('health') ? '<button class="lnk" data-act="health-withdraw">Widerrufen</button>' : '<button class="lnk" data-act="health-ask">Erteilen</button>'}</div>
      <label class="row tgl" style="cursor:pointer;min-height:64px"><span style="display:flex;flex-direction:column;gap:2px"><span>Nutzungsstatistik teilen</span><span class="small muted">Ohne Namen und Inhalte, 90 Tage</span></span><input type="checkbox" role="switch" id="stats-tgl" ${hasConsent('analytics') ? 'checked' : ''}><i aria-hidden="true"></i></label>
    </div>
    <div class="rows glass"><a class="row" href="#rechtliches:datenschutz">Datenschutzerklärung<span class="v">›</span></a><a class="row" href="#daten">Deine Daten<span class="v">›</span></a></div>`;
}
let DATA = { del: false, file: null };
function viewData() {
  const pr = PROFILES[cfg.me] || {}, until = pr.deleted_at ? new Date(new Date(pr.deleted_at).getTime() + 30 * 864e5) : null;
  return `<h1 class="display" style="font-size:30px">Deine Daten</h1>
    ${until ? `<section class="card" style="border-color:var(--danger)"><b style="color:var(--danger)">Löschung beantragt</b><span class="small">Dein Konto wird am <b>${until.toLocaleDateString('de-DE')}</b> endgültig gelöscht. Bis dahin kannst du es dir anders überlegen.</span><button class="btn" data-act="del-cancel">Löschung zurücknehmen</button></section>` : ''}
    <section class="card"><b>Daten exportieren</b><span class="small muted">Profil, Trainings, Pläne, Notizen, Bibliothek, Freunde und Einwilligungen als eine Datei. Chats bleiben verschlüsselt. Vault-Bilder sicherst du im Vault über „Backup“.</span>
      <button class="btn" data-act="data-export">Export erstellen</button>
      ${DATA.file ? `<div class="filerow"><span class="mono small">${esc(DATA.file.name)}<br><span class="muted">${Math.max(1, Math.round(DATA.file.size / 1024))} KB</span></span><button class="lnk" data-act="data-share">Teilen</button></div>` : ''}</section>
    ${until ? '' : `<section class="card"><b>Konto löschen</b><span class="small muted">Dein Konto und alle Daten werden nach 30 Tagen endgültig gelöscht. Bis dahin kannst du dich anmelden und die Löschung zurücknehmen.</span>
      <button class="btn ghost danger-t" data-act="del-ask" style="border-color:var(--danger)">Konto löschen</button></section>`}`;
}
let FB = { kind: 'idee', meta: true };
function viewFeedback() {
  const K = { idee: ['Idee', 'Was fehlt dir in BUILT?', 'z. B. Ich hätte gern einen Timer für Supersätze'], fehler: ['Fehler', 'Was ist passiert? Was hast du davor gemacht?', 'z. B. Nach dem Speichern war der letzte Satz weg'], lob: ['Lob', 'Was gefällt dir?', 'z. B. Die Rekorde motivieren mich'] }, k = K[FB.kind];
  return `<h1 class="display" style="font-size:30px">Was können wir besser machen?</h1>
    <div class="seg" role="group" aria-label="Art">${Object.entries(K).map(([v, x]) => `<button data-act="fb-kind" data-v="${v}" aria-pressed="${FB.kind === v}">${x[0]}</button>`).join('')}</div>
    <label class="small muted" for="fb-text">${k[1]}</label>
    <textarea class="inp" id="fb-text" rows="7" maxlength="4000" placeholder="${esc(k[2])}"></textarea>
    <div class="rows glass"><label class="row tgl" style="cursor:pointer"><span style="display:flex;flex-direction:column;gap:2px"><span>App-Version und Gerät mitsenden</span><span class="small muted">${APP_VERSION} · ${/iPhone/.test(navigator.userAgent) ? 'iPhone' : 'Gerät'}. Hilft bei Fehlern.</span></span><input type="checkbox" role="switch" id="fb-meta" ${FB.meta ? 'checked' : ''}><i aria-hidden="true"></i></label></div>
    <span class="small muted">Dein Feedback wird mit deinem Konto gespeichert, damit wir nachfragen können. Keine Trainings- oder Chatinhalte.</span>
    <button class="btn primary" data-act="fb-send">Feedback senden</button>`;
}
async function exportData() {
  const r = await sb.rpc('export_my_data');
  if (r.error) { toast('Export hat nicht geklappt. Bitte später noch einmal.'); return; }
  const name = `BUILT-Export-${todayStr()}.json`;
  DATA.file = new File([JSON.stringify({ app: 'BUILT', version: APP_VERSION, created: new Date().toISOString(), data: r.data }, null, 2)], name, { type: 'application/json' });
  render();
}
async function shareData() {
  const f = DATA.file; if (!f) return;
  try { if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: 'BUILT-Export' }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function deleteSheet() {
  sheet(`<h2>Konto wirklich löschen?</h2><ul class="dots"><li>Du wirst sofort abgemeldet und bist für Freunde nicht mehr sichtbar.</li>${isOwner() && crewMates().length ? '<li>Du verlässt die Crew, das älteste Mitglied wird Crew-Chef.</li>' : ''}<li>Innerhalb von 30 Tagen kannst du dich anmelden und die Löschung zurücknehmen. Danach ist alles endgültig weg.</li></ul>
    <div class="btnrow col"><button class="btn danger" data-act="del-yes">Ja, Konto löschen</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`);
}

/* ---------- 3.11.6: Geschätzte Dauer eines Trainingstags (Manu 27.12.) ----------
   Aufwärmen 6 Min. + je Satz Arbeitszeit und Satzpause des eigenen Ziels (restSec) + Weg und Einstellen je Übung.
   Eine Wiederholung rechnet mit 4 s (0,5–8 s wirken für den Muskelaufbau ähnlich: Schoenfeld et al. 2015).
   Ab 3 eigenen Trainings gleicht das tatsächliche Tempo die Schätzung an (Median der letzten 8, 0,6- bis 1,5-fach). */
const REP_SEC = 4, SETUP_SEC = 45, WARM_SEC = 360;
function setSec(x, reps) {
  if (x.type === 'ca') return reps * 60;
  const side = PER_SIDE.has(x.id) ? 2 : 1;
  return (isTimed(x.type) || x.kt ? reps : reps * REP_SEC) * side + (SIDE_HOLD.has(x.id) ? SIDE_SWITCH : 0);
}
// list: [{ x, reps: [Wdh., Sekunden oder Minuten je Satz] }]
function rawSec(list, aim) {
  let t = 0, last = 0;
  list.forEach(({ x, reps }, i) => { if (!reps.length) return; const mate = z => z && x.ss && z.x.ss === x.ss ? z.x : null, nx = mate(list[i + 1]), pv = mate(list[i - 1]);   // 3.12: Supersatz: A → B 10 s Wechsel, dann die längere Pause
    last = x.type === 'ca' ? 0 : nx ? 10 : Math.max(restSec(x, '', aim), pv ? restSec(pv, '', aim) : 0); t += SETUP_SEC + (x.warmup ? 90 : 0) + reps.reduce((a, r) => a + setSec(x, r) + last, 0); });
  return t ? t - last + (list.some(o => o.x.type !== 'ca' && o.reps.length) ? WARM_SEC : 0) : 0;
}
function paceOf(p = cfg.me) {
  const q = st().workouts.filter(w => w.person === p && !w.abort && !w.data.abort && !w.data.deload && w.data.start && w.data.end).slice(-8).map(w => {
    const real = (new Date(w.data.end) - new Date(w.data.start)) / 1000; if (real < 900 || real > 3 * 3600) return 0;
    const raw = rawSec((w.data.entries || []).map(en => { const L = libGet(en.exId), x = L ? { ...exFromLib(L), type: en.type === 'kt' ? 'kg' : en.type, kt: en.type === 'kt' } : { id: en.exId, type: en.type }; if (en.ss) x.ss = [en.exId, en.ss.w].sort().join('+'); return { x, reps: (en.sets || []).map(z => int(en.type === 'tr' ? z.w : z.r)).filter(r => r > 0) }; }), w.data.aim || 'muskel');
    return raw ? real / raw : 0;
  }).filter(Boolean).sort((a, b) => a - b);
  return q.length < 3 ? 1 : Math.min(1.5, Math.max(0.6, q[q.length >> 1]));
}
// Minuten auf 5 gerundet, 0 = keine Übungen
function planMinutes(exs) {
  const list = exs.map(e => { const x = aimEx(e); return { x, reps: Array.from({ length: Math.max(1, +x.sets || 1) }, () => (x.min + x.max) / 2) }; });
  const raw = rawSec(list); if (!raw) return 0;
  return Math.max(5, Math.round(raw * (list.every(o => o.x.type === 'ca') ? 1 : paceOf()) / 300) * 5);
}
const planDur = exs => { const m = planMinutes(exs); return !m ? '' : m < 60 ? `ca. ${m} min` : `ca. ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };

/* ---------- Plan-Builder ----------
   Oben Mein Plan / Crew-Plan, darunter die Trainingstage als Kürzel (bis zu 6), „+ Tag“ und der Stift für Name, Kürzel und Löschen.
   Änderungen am Crew-Plan gehen als Vorschlag an die Crew (Glocke), Mein Plan gilt nur für mich. */
let planKind = null;   // gewählter Plan im Plan-Tab, null = der aktuelle
const pkind = () => (planKind === 'crew' && !hasCrew() ? 'crew' : planKind || curPlan());
const builderDirty = () => !!builder && Object.values(builder.dirty).some(Boolean);
function ensureBuilder() {
  const k = pkind();
  if (builder && builder.kind === k && builderDirty()) return;
  const work = clone(planOf(cfg.me, k));
  const cur = builder && builder.kind === k && work[builder.day] ? builder.day : (draft && draft.plan === k && work[draft.day] ? draft.day : nextDay(cfg.me, k));
  builder = { kind: k, day: work[cur] ? cur : PD(work)[0], work, dirty: {} };
}
function viewPlan() {
  const k = pkind();
  const seg = `<div class="seg" role="group" aria-label="Plan"><button data-act="pkind" data-v="mine" aria-pressed="${k === 'mine'}">Mein Plan</button><button data-act="pkind" data-v="crew" aria-pressed="${k === 'crew'}">Crew-Plan</button></div>`;
  if (k === 'crew' && !hasCrew()) return `${seg}<section class="card nocrew"><h2>Du bist noch in keiner Crew</h2><p>Gründe eine mit deinen Buddies und trainiert nach einem gemeinsamen Plan.</p>
      <a class="btn primary" href="#crew" style="width:100%">${ICON_CREW14.replace(/14/g, '20')}Crew gründen</a></section>
      <p class="small muted" style="margin:0 2px">Bis dahin trainierst du mit „Mein Plan“.</p>`;
  ensureBuilder();
  const b = builder, d = b.day, w = b.work[d], crew = k === 'crew';
  const days = PD(b.work);
  const chips = days.map(x => `<button class="dchip" data-act="bday" data-v="${x}" aria-pressed="${x === d}"><i style="background:${TONE_HEX[DAY_TONE[x]]}"></i>${esc(b.work[x].short || DAY_SHORT[x])}${b.dirty[x] ? '<span class="mark" aria-label="geändert"></span>' : ''}</button>`).join('')
    + (days.length < DAYS.length ? `<button class="dchip add" data-act="bday-add">+ Tag</button>` : '');
  const rows = w.exercises.map((x, i) => {
    const y = w.exercises[i + 1], ss = z => x.ss && z && z.ss === x.ss; if (ss(w.exercises[i - 1])) return '';
    if (ss(y)) { const rg = z => { const q = aimEx(z); return `${q.min}–${q.max}${isTimed(z.type) || q.kt ? ' s' : ' Wdh.'}`; }; return `<div class="prow sspr tone-${DAY_TONE[d]}">
      <div class="n"><span class="ssl">${ICON_LINK}Supersatz · ${x.sets} ${+x.sets === 1 ? 'Runde' : 'Runden'}</span><b>${esc(exName(x))} + ${esc(exName(y))}</b><span class="ssp"><span><i class="abx">A</i>${rg(x)}</span><span><i class="abx">B</i>${rg(y)}</span></span>${x.warmup || y.warmup ? '<span class="tags"><span class="tag">Aufwärmsatz</span></span>' : ''}</div>
      <div class="tools"><button class="tool" data-act="bmove" data-i="${i}" data-v="-1" aria-label="Nach oben" ${i === 0 ? 'disabled' : ''}>${ICON.up}</button><button class="tool" data-act="bmove" data-i="${i}" data-v="1" aria-label="Nach unten" ${i + 1 === w.exercises.length - 1 ? 'disabled' : ''}>${ICON.down}</button></div>
      ${notesBlock(x.id, k)}${notesBlock(y.id, k)}
      <div class="acts"><button data-act="bedit" data-i="${i}">Bearbeiten</button><button data-act="bsplit" data-i="${i}">Trennen</button><button class="del" data-act="bremove" data-i="${i}">Entfernen</button></div>
    </div>`; }
    return `<div class="prow">
      <div class="n"><b>${esc(exName(x))}</b><span class="small muted">${TYPE_LABEL[x.type]} · ${x.sets}×${aimEx(x).min}–${aimEx(x).max}${isTimed(x.type) || aimEx(x).kt ? ' s' : x.type === 'ca' ? ' Min.' : ''}${aimEx(x) !== x ? ' · ' + AIM_NAME[aimOf()] : ''}${x.type !== 'time' && x.step ? ` · +${fmtN(x.step)} kg` : ''}</span>
        ${(crew && x.personal) || x.warmup || libOwn(x.id) ? `<span class="tags">${crew && x.personal ? '<span class="tag">Nur ich</span>' : ''}${x.warmup ? '<span class="tag">Aufwärmsatz</span>' : ''}${libOwn(x.id) ? '<span class="tag">Eigene</span>' : ''}</span>` : ''}</div>
      <div class="tools"><button class="tool" data-act="bmove" data-i="${i}" data-v="-1" aria-label="Nach oben" ${i === 0 ? 'disabled' : ''}>${ICON.up}</button><button class="tool" data-act="bmove" data-i="${i}" data-v="1" aria-label="Nach unten" ${i === w.exercises.length - 1 ? 'disabled' : ''}>${ICON.down}</button></div>
      ${notesBlock(x.id, k)}
      <div class="acts"><button data-act="bedit" data-i="${i}">Bearbeiten</button><button data-act="breplace" data-i="${i}">Austauschen</button><button class="del" data-act="bremove" data-i="${i}">Entfernen</button></div>
    </div>`; }).join('');
  const dirty = days.filter(x => b.dirty[x]), dn = x => esc(b.work[x].short || DAY_SHORT[x]);
  const changes = dirty.map(x => ({ d: x, c: diffPlan(planOf(cfg.me, k)[x] || EMPTY_DAY, b.work[x], false) })).filter(o => o.c.length);
  const mates = crew ? (CREW.members || []).filter(p => p !== cfg.me) : [];
  return `${seg}
    <div class="dayrow"><div class="dscroll"><div class="rowc" role="group" aria-label="Trainingstag">${chips}</div></div><button class="iconbtn" data-act="bday-edit" aria-label="Trainingstag umbenennen" style="width:44px;height:44px">${ICON.pen || '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>'}</button></div>
    <div class="pbtns"><a class="btn ghost glass" href="#bibliothek">${ICON.book}Bibliothek</a><a class="btn ghost glass" href="#notizen:${k}">${ICON.note.replace('<svg ', '<svg width="20" height="20" ')}Notizen</a></div>
    <div class="dayt"><span class="day t-${DAY_TONE[d]}">${esc(w.short || DAY_SHORT[d])}</span><b>${esc(w.title)}</b></div>
    ${w.exercises.length ? `<div class="dayd mono">${w.exercises.length} ${w.exercises.length === 1 ? 'Übung' : 'Übungen'} · ${(n => `${n} ${n === 1 ? 'Satz' : 'Sätze'}`)(w.exercises.reduce((a, x) => a + (+x.sets || 0), 0))} · ${planDur(w.exercises)}</div>` : ''}
    <section class="card" style="padding:4px 16px 16px">${rows || '<div class="empty">Noch keine Übungen an diesem Tag.</div>'}
      <button class="btn ghost" data-act="badd" style="margin-top:8px">+ Übung hinzufügen</button></section>
    ${crew && mates.length ? `<p class="small muted" style="margin:0 2px">${mates.map(nm).join(', ')} ${mates.length === 1 ? 'bekommt' : 'bekommen'} nur Änderungen an gemeinsamen Übungen gemeldet. Übungen mit „Nur ich“ lösen nie eine Meldung aus.</p>` : ''}
    ${changes.length ? `<section class="card"><b>Ungespeicherte Änderungen</b>${changes.map(o => `${dirty.length > 1 || o.d !== d ? `<div><span class="day t-${DAY_TONE[o.d]}">${dn(o.d)}</span></div>` : ''}${diffList(o.c)}`).join('')}</section>` : ''}
    ${dirty.length ? `<div style="height:56px"></div><div class="savebar"><span>${dirty.length > 1 ? `${dirty.length} Tage geändert` : `${dn(dirty[0])} geändert`}</span><button class="btn ghost" data-act="bdiscard">Verwerfen</button><button class="btn primary" data-act="bsave">Speichern</button></div>` : ''}`;
}
function markDirty() { ssTidy(builder.work[builder.day].exercises); builder.dirty[builder.day] = diffPlan(planOf(cfg.me, builder.kind)[builder.day] || EMPTY_DAY, builder.work[builder.day], false).length > 0; }
// 3.11.2: neuer Tag für Kraft oder Cardio. Das Gerät klappt erst bei „Cardio“ auf.
let DAYART = '', DAYDEV = '';
function dayArt(v) {
  const t = $('#dn-title'), s = $('#dn-short'), box = $('#dn-dev'); if (!t || !box) return;
  const auto = /^Tag \d$/.test(t.value.trim()) || t.value.trim() === 'Cardio', n = PD(builder.work).length;
  DAYART = v; box.hidden = v !== 'cardio';
  document.querySelectorAll('#dayform [data-act="dn-art"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  if (auto) { t.value = v === 'cardio' ? 'Cardio' : 'Tag ' + n; s.value = v === 'cardio' ? 'CAR' : 'T' + n; }
  $('#dn-err').hidden = true;
}
function dayDev(id) { DAYDEV = id; document.querySelectorAll('#dn-dev .pzpill').forEach(b => { const on = b.dataset.v === id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); $('#dn-err').hidden = true; }
// Neuer Tag: nächste freie Kennung, Name und Kürzel gleich im Stift-Dialog
function addPlanDay() {
  const free = DAYS.find(x => !builder.work[x]); if (!free) return;
  const n = PD(builder.work).length + 1;
  builder.work[free] = { title: 'Tag ' + n, short: 'T' + n, exercises: [] };
  DAYART = 'kraft'; DAYDEV = '';
  builder.day = free; builder.dirty[free] = true; dayEditSheet(true);
}
function dayEditSheet(isNew, askDel) {
  const b = builder, d = b.day, w = b.work[d], crew = b.kind === 'crew';
  const mates = crew && hasCrew() ? (CREW.members || []).filter(p => p !== cfg.me) : [];
  const canDel = PD(b.work).length > 1 && (planOf(cfg.me, b.kind)[d] || isNew);
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet form tone-${DAY_TONE[d]}" id="dayform" role="dialog" aria-modal="true" aria-labelledby="rn-t" novalidate>
    <div class="rowbetween" style="align-items:center"><span class="eyebrow">${crew ? 'Crew-Plan' : 'Mein Plan'} · ${esc(w.short || DAY_SHORT[d])}</span><button class="iconbtn glass" type="button" data-act="mclose" aria-label="Schließen">${ICON.x}</button></div>
    <h2 id="rn-t" style="margin-top:-6px">${isNew ? 'Neuer Trainingstag' : 'Trainingstag umbenennen'}</h2>
    ${isNew ? '<div class="seg" role="group" aria-label="Art"><button type="button" data-act="dn-art" data-v="kraft" aria-pressed="true">Kraft</button><button type="button" data-act="dn-art" data-v="cardio" aria-pressed="false">Cardio</button></div>' : ''}
    <div class="dayinputs"><label>Name<input class="inp" id="dn-title" value="${esc(w.title)}" maxlength="40"></label><label>Kürzel<input class="inp" id="dn-short" value="${esc(w.short || DAY_SHORT[d])}" maxlength="6" autocapitalize="characters"></label></div>
    ${isNew ? `<div class="pzsec" id="dn-dev" hidden><span class="eyebrow">Gerät</span><div class="pzpills" role="group" aria-label="Gerät">${caDevs().map(L => `<button type="button" class="pzpill" data-act="dn-dev" data-v="${esc(L.id)}" aria-pressed="false">${esc(L.name)}</button>`).join('')}</div></div>` : ''}
    <span class="help">${crew ? (mates.length ? `Wird mit deiner Crew abgeglichen. ${mates.map(nm).join(', ')} ${mates.length === 1 ? 'bekommt' : 'bekommen'} die Änderung über die Glocke.` : 'Wird mit deiner Crew abgeglichen.') : 'Gilt nur für deinen Plan.'}</span>
    <div class="err" id="dn-err" hidden></div>
    ${askDel ? `<div class="confirm"><b>${esc(w.short)} wirklich löschen?</b><span class="small muted">${crew ? 'Deine Crew bekommt die Änderung über die Glocke. ' : ''}Deine Trainings an diesem Tag bleiben im Verlauf.</span>
      <div class="btnrow"><button class="btn small danger" type="button" data-act="bday-del-yes">Ja, löschen</button><button class="btn small ghost" type="button" data-act="bday-del-no">Abbrechen</button></div></div>`
    : `<div class="btnrow col"><button class="btn primary" type="submit">${isNew ? 'Tag anlegen' : 'Speichern'}</button>${canDel && !isNew ? '<button class="btn ghost danger-t" type="button" data-act="bday-del">Tag löschen</button>' : ''}<button class="btn ghost" type="button" data-act="${isNew ? 'bday-cancel' : 'mclose'}">Abbrechen</button></div>`}
  </form></div>`;
  if (isNew) setTimeout(() => { const t = $('#dn-title'); if (t) t.select(); }, 30);
}
function submitDayForm() {
  const title = $('#dn-title').value.trim(), short = $('#dn-short').value.trim().toUpperCase();
  const err = m => { const e = $('#dn-err'); e.textContent = m; e.hidden = false; };
  if (!title) return err('Bitte gib dem Tag einen Namen.');
  if (!short) return err('Bitte gib ein Kürzel an, z. B. B&T.');
  const w = builder.work[builder.day], L = DAYART === 'cardio' && !w.exercises.length ? libGet(DAYDEV) : null;
  if (DAYART === 'cardio' && !w.exercises.length && !L) return err('Wähle noch ein Gerät.');
  if (L) w.exercises.push(exFromLib(L, { sets: 1 }));
  DAYART = '';
  w.title = title.slice(0, 40); w.short = short.slice(0, 6);
  closeModal(); markDirty(); savePlan(builder.day);
}
function deletePlanDay() {
  const b = builder, d = b.day, k = b.kind;
  if (!planOf(cfg.me, k)[d]) { delete b.work[d]; delete b.dirty[d]; b.day = PD(b.work)[0]; closeModal(); render(); return; }
  if (PD(b.work).length < 2) return;
  const short = b.work[d].short || DAY_SHORT[d];
  addEvent('plan_change', { day: d, deleted: true, short, title: b.work[d].title, ...(k === 'mine' ? { plan: 'mine' } : {}) }, `${short} gelöscht`, { private: k === 'mine' });
  delete b.work[d]; delete b.dirty[d]; b.day = PD(b.work)[0]; if (!builderDirty()) builder = null;   // 3.11.1: offene Änderungen anderer Tage bleiben
  closeModal(); toast(`${short} gelöscht`); render();
}
// 3.11.1: „Speichern“ sichert alle geänderten Tage zusammen (vorher nur den offenen Tag, verschobene Übungen gingen verloren oder standen doppelt).
// only = nur dieser Tag (Tag umbenennen, einzelner Schritt aus „Dein Trainer“)
function savePlan(only) {
  const b = builder, k = b.kind, mates = k === 'crew' && hasCrew() ? (CREW.members || []).filter(p => p !== cfg.me) : [];
  const saved = []; let notify = false;
  (only ? [only] : PD(b.work).filter(d => b.dirty[d])).forEach(d => {
    const w = b.work[d], old = planOf(cfg.me, k)[d], before = old || EMPTY_DAY;
    w.short = (w.short || '').trim() || DAY_SHORT[d];
    const changes = diffPlan(before, w, false);
    b.dirty[d] = false;
    if (!changes.length && old) return;
    if (k === 'mine') addEvent('plan_change', { plan: 'mine', day: d, title: w.title, short: w.short, exercises: clone(w.exercises), changes, v2: true }, `Mein Plan: ${w.short} geändert`, { private: true });
    else {
      if (mates.some(p => sharedDiff(before, w).length > 0 && sharedDiff(st().plans[p][d] || EMPTY_DAY, w).length > 0)) notify = true;
      addEvent('plan_change', { day: d, title: w.title, short: w.short, exercises: clone(w.exercises), changes, v2: true }, `${w.short} geändert: ${changes.map(diffText).join('; ')}`);
    }
    saved.push(w.short);
  });
  if (saved.length) toast(`${saved.length > 1 ? saved.slice(0, -1).join(', ') + ' und ' + saved[saved.length - 1] : saved[0]} gespeichert.${notify ? ` ${mates.length === 1 ? pname(mates[0]) + ' bekommt' : 'Deine Crew bekommt'} einen Hinweis.` : ''}`);
  render();
}
// 3.9.3: Schalter mit zwei Seiten (wie Privat | Crew bei der Notiz), Wert im versteckten Feld
const ICON_CAL14 = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/><rect x="7.5" y="13.5" width="3.5" height="3" rx=".6" fill="currentColor" stroke="none"/></svg>';
const ICON_PIN14 = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/></svg>';
const swPair = (name, val, a, b, label) => `<div class="seg nswitch fsw" role="group" aria-label="${esc(label)}" data-name="${name}"><input type="hidden" name="${name}" value="${esc(val)}">${[a, b].map(([v, ic, t]) => `<button type="button" data-act="fsw" data-v="${v}" aria-pressed="${val === v}">${ic}${t}</button>`).join('')}</div>`;
const swWhen = v => swPair('when', v, ['today', ICON_CAL14, 'Nur heute'], ['plan', ICON_PIN14, 'Fest im Plan'], 'Nur heute oder fest im Plan');
const swWho = v => swPair('who', v, ['crew', ICON_CREW14, 'Für die Crew'], ['me', ICON_LOCK14, 'Nur für mich'], 'Für die Crew oder nur für mich');
const warmSw = (on, crew) => `<label class="tgl tone" id="f-warm-l"><span>Aufwärmsatz<small>Ein Satz mit 60 % × 6 vor den Arbeitssätzen.${crew ? ' Wird mit deiner Crew abgeglichen.' : ''}</small></span><input type="checkbox" role="switch" id="f-warmup" name="warmup" ${on ? 'checked' : ''}><i aria-hidden="true"></i></label>`;
const sheetHead = (eyebrow, title) => `<div class="shead"><button type="button" class="iconbtn" data-act="mclose" aria-label="Zurück ohne Speichern">${ICON.left}</button><span class="shead-t"><span class="eyebrow">${eyebrow}</span><b>${title}</b></span></div>`;
function exerciseForm(mode, i, keep) {
  const w = builder.work[builder.day], old = mode === 'add' ? null : w.exercises[i];
  if (!keep || !PK || PK.ctx !== 'plan') {
    PK = { ctx: 'plan', mode, i, x: mode === 'replace' ? old : null, day: builder.day, sel: mode === 'edit' ? old.id : '', q: '', group: mode === 'replace' ? 'Passend' : 'Alle', exclude: fullIds(w.exercises), day_: w.exercises.filter((y, k) => mode === 'add' || k !== i), vals: null };
    if (mode === 'replace') PK.exclude.add(old.id);
  }
  PK.reopen = () => exerciseForm(mode, i, true);
  PK.onSel = L => planFormSel(L, true);
  const x = mode === 'edit' ? old : { sets: old ? old.sets : 3, min: old ? old.min : 8, max: old ? old.max : 12, step: old && !isTimed(old.type) ? old.step : 2.5, warmup: false, personal: old ? old.personal : false, image: '', type: old ? old.type : 'kg', gear: old ? old.gear : '' };
  const title = mode === 'add' ? 'Neue Übung' : mode === 'edit' ? 'Übung im Plan' : 'Übung austauschen';
  const v = (k, d) => esc(pkVal(k, d));
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet full form tone-${DAY_TONE[builder.day]}" id="exform" data-mode="${mode}" data-i="${i ?? ''}" novalidate>
    ${sheetHead(`${builder.kind === 'mine' ? 'Mein Plan' : 'Crew-Plan'} · ${esc(w.short || DAY_SHORT[builder.day])}`, title)}
    <h2>${title}</h2>
    ${mode === 'replace' ? `<p class="help" style="margin:0">Ersetzt <b>${esc(old.name)}</b>. Deren bisherige Einträge bleiben im Archiv erhalten.</p>` : ''}
    ${mode === 'edit' ? '' : pickBlock('Übung aus der Bibliothek')}
    <div id="pf-info"></div>
    ${builder.kind === 'crew' ? swWho(pkVal('who', x.personal ? 'me' : 'crew')) : ''}
    <div class="grid3"><label>Sätze<input class="inp" id="f-sets" name="sets" inputmode="numeric" value="${v('sets', x.sets)}"></label>
      <label><span id="f-unit-min">${fromLab(x.type)}</span><input class="inp" id="f-min" name="min" inputmode="numeric" value="${v('min', x.min)}"></label>
      <label>bis<input class="inp" id="f-max" name="max" inputmode="numeric" value="${v('max', x.max)}"></label></div>
    ${warmSw(pkVal('warmup', x.warmup ? 'on' : '') === 'on', builder.kind === 'crew').replace('id="f-warm-l"', `id="f-warm-l" ${x.type === 'kg' ? '' : 'hidden'}`)}
    <div id="f-gg" class="persbox none"></div>
    <div id="f-ss"></div>
    <div class="err" id="f-err" hidden></div>
    <div class="sbar"><button class="btn primary" type="submit">${mode === 'replace' ? 'Austauschen' : 'Übernehmen'}</button></div>
  </form></div>`;
  if (mode !== 'edit') renderPick();
  planFormSel(libGet(PK.sel), false);
}
// Gewählte Übung im Plan-Formular: Art, Muskeln, Ausführung aus der Bibliothek, Spanne als Vorschlag
function planFormSel(L, fill) {
  const box = $('#pf-info'); if (!box) return;
  if (!L) { box.innerHTML = ''; return; }
  const tk = DAY_TONE[builder.day], crew = builder.kind === 'crew', old = PK.mode === 'edit' ? builder.work[builder.day].exercises[PK.i] : null;
  // 3.12: Gerät gehört immer dir, der Griff gilt für die Crew, außer du weichst ab
  const gr = fill || !old ? (fill ? pickGrip(L, PK.day_, PK.q) : pkVal('grip', pickGrip(L, PK.day_, PK.q))) : pkVal('grip', gripOf(old));
  const g = L.type !== 'kg' ? '' : old ? pkVal('gear', myGear(old)) : fill ? myGear(libX(L, '', gr)) : pkVal('gear', myGear(libX(L, '', gr)));
  PK.g0 = old ? myGear(old) : null;
  box.innerHTML = `<div class="pfinfo"><div class="rowbetween"><b>${esc(L.name)}</b><span class="tag" style="margin:0">${typeTag(L)}</span></div>
    <div id="pf-mus">${musPreview(musFor(L, gr), tk)}</div>
    <span class="small ${L.cue ? 'muted' : 'warn-t'}">${L.cue ? esc(L.cue) : 'Noch keine Ausführungshinweise hinterlegt.'}</span>
    <button type="button" class="btn small ghost" data-act="lib-edit" data-id="${esc(L.id)}" style="align-self:flex-start">${L.owner === cfg.me ? 'Eigene Übung bearbeiten' : 'In der Bibliothek ansehen'}</button></div>`;
  if (fill && PK.mode !== 'edit') { $('#f-sets').value = L.sets; $('#f-min').value = L.min; $('#f-max').value = L.max; }
  $('#f-unit-min').textContent = fromLab(L.type);
  $('#f-warm-l').hidden = L.type !== 'kg';
  $('#f-gg').outerHTML = ggFields(L, g, gr, { tk, crew, who: pkVal('gwho', old && old.mg ? 'me' : 'crew') });
  const ssb = $('#f-ss'); if (ssb) ssb.innerHTML = !crew && old && L.type !== 'ca' ? ssField() : '';
}
/* ---------- 3.12: Supersatz im Plan (nur „Mein Plan“) ----------
   SSF = { tab, ex: [A, B] als Arbeitskopien, rounds, warm, refs: die Übungen, die schon im Tag stehen }. Erst „Übernehmen“ schreibt in den Plan. */
let SSF = null;
const ssField = () => `<div class="ddfield"><span class="lh"><b>Supersatz</b></span><button type="button" class="ddb" data-act="ss-pick">${ICON_LINK}<span class="ddn">Zweite Übung wählen</span>${ICON_GO}</button></div>`;
const ssOf = x => ({ id: x.id, old: x, g0: myGear(x), min: x.min, max: x.max, gear: x.type === 'kg' ? myGear(x) : '', grip: gripOf(x) });
function ssFromForm() {
  const f = new FormData($('#exform')), x = builder.work[builder.day].exercises[PK.i], err = m => { const e = $('#f-err'); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: 'center' }); return null; };
  const sets = int(f.get('sets')), min = int(f.get('min')), max = int(f.get('max'));
  if (!sets || sets > 10) return err('Sätze: bitte eine Zahl von 1 bis 10.'); if (!min || !max || min > max) return err('Bitte gib eine gültige Spanne an, z. B. 8 bis 12.');
  return { ...ssOf(x), min, max, gear: f.get('gear') || '', grip: f.get('grip') || '' };
}
// Gegenspieler: bekannte Muskelpaare, die sich im Supersatz kaum stören
const ANTAG = [['bizeps brachialis', 'trizeps_l trizeps_s'], ['brust_o brust_u', 'rhomboiden trapez_mu latissimus'], ['quad_rf quad_vl quad_vm', 'hams_a hams_i'], ['bauch', 'ruecken_u'], ['adduktoren', 'gluteus_m'], ['schulter_v schulter_s', 'latissimus schulter_h']].map(p => p.map(z => z.split(' ')));
function antag(x) { const m = musOf(x).p, o = new Set(); ANTAG.forEach(([a, b]) => { if (a.some(k => m.includes(k))) b.forEach(k => o.add(k)); if (b.some(k => m.includes(k))) a.forEach(k => o.add(k)); }); m.forEach(k => o.delete(k)); return o; }
function antagList(list, x) { const A = antag(x), M = new Set(musOf(x).p); return list.map(L => ({ L, n: L.p.filter(k => A.has(k)).length })).filter(o => o.n && o.L.id !== x.id && !o.L.p.some(k => M.has(k))).sort((a, b) => b.n / b.L.p.length - a.n / a.L.p.length || b.n - a.n || a.L.name.localeCompare(b.L.name, 'de')).map(o => o.L); }
const ssName = o => exName({ ...o.old, id: o.id, type: (libGet(o.id) || {}).type, name: (libGet(o.id) || {}).name || '', gear: o.gear, grip: o.grip, mg: '' });
function ssPickForm(slot) {
  const w = builder.work[builder.day], o = SSF.ex[1 - slot], L = libGet(o.id);
  PK = { ctx: 'ss', slot, x: libX(L, o.gear, o.grip), day: builder.day, sel: '', q: '', group: antagList(libVisible(), libX(L)).length ? 'Passend' : 'Alle', exclude: new Set([o.id, ...(SSF.ex[slot] ? [SSF.ex[slot].id] : []), ...libAll().filter(z => z.type === 'ca').map(z => z.id)]), day_: w.exercises.filter(x => !SSF.refs.includes(x)), vals: null };
  PK.reopen = () => { const keep = PK; ssPickForm(slot); Object.assign(PK, { sel: '', q: keep.q, group: keep.group }); renderPick(); const id = keep.sel; if (id) { PK.sel = id; ssChoose(libGet(id)); } };
  PK.onSel = ssChoose;
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet full form tone-${DAY_TONE[builder.day]}" id="sspick" novalidate>
    ${sheetHead(`${esc(ssName(o))} · ${esc(w.short || DAY_SHORT[builder.day])}`, 'Supersatz mit')}<h2>Supersatz mit</h2>${pickBlock('Übung aus der Bibliothek')}</form></div>`;
  renderPick();
}
function ssChoose(L) {
  if (!L) return; const o = SSF.ex[1 - PK.slot], there = PK.day_.find(x => x.id === L.id);
  if (!there) return ssTake(false);
  ddSheet({ eyebrow: '', title: 'Schon im Plan', rows: [], tk: DAY_TONE[builder.day] });
  $('#dds .sheet').innerHTML = `<div class="rowbetween"><span class="eyebrow">Supersatz mit ${esc((libGet(o.id) || {}).name)}</span><button type="button" class="iconbtn" data-act="ss-other" aria-label="Schließen" style="width:38px;height:38px">${ICON.x}</button></div><h2>Schon im Plan</h2>
    <p style="margin:0;line-height:1.45">${esc(exName(there))} steht an diesem Tag schon mit ${there.sets}×${there.min}–${there.max}. Soll die Übung in den Supersatz wandern? Es ${SSF.rounds === 1 ? 'bleibt bei 1 Runde' : `bleibt bei ${SSF.rounds} Runden`} wie bei ${esc((libGet(o.id) || {}).name)}.</p>
    <div class="btnrow col"><button type="button" class="btn primary" data-act="ss-use">Ja, diese verwenden</button><button type="button" class="btn ghost" data-act="ss-other">Andere Übung suchen</button></div>`;
}
function ssTake(use) {
  const L = libGet(PK.sel), slot = PK.slot, there = use && PK.day_.find(x => x.id === L.id); ddsClose();
  let n; if (there) n = ssOf(there); else { const gr = pickGrip(L, PK.day_, PK.q), d = exFromLib(L, gr ? { grip: gr } : {}); n = { id: L.id, old: null, g0: null, min: L.min, max: L.max, gear: L.type === 'kg' ? myGear(d) : '', grip: gr }; }
  SSF.ex[slot] = n; if (there) SSF.refs.push(there); SSF.tab = slot; ssForm();
}
function ssForm() {
  const S = SSF, o = S.ex[S.tab], L = libGet(o.id), tk = DAY_TONE[builder.day], w = builder.work[builder.day];
  PK = { ctx: 'ssf', day: builder.day, vals: null, day_: [], reopen: ssForm };
  $('#modal').innerHTML = `<div class="backdrop" data-act="mclose-bg"><form class="sheet full form tone-${tk}" id="ssform" novalidate>
    ${sheetHead(`Mein Plan · ${esc(w.short || DAY_SHORT[builder.day])}`, 'Supersatz im Plan')}<h2>Supersatz im Plan</h2>
    <div class="seg sstog" role="group" aria-label="Übung">${S.ex.map((q, k) => `<button type="button" data-act="ss-tab" data-v="${k}" aria-pressed="${k === S.tab}"><span class="abx">${'AB'[k]}</span><span class="ddn">${esc((libGet(q.id) || {}).name || '')}</span></button>`).join('')}</div>
    <div class="pfinfo"><div class="rowbetween"><b>${esc(L.name)}</b><span class="tag" style="margin:0">${typeTag(L)}</span></div><div id="pf-mus">${musPreview(musFor(L, o.grip), tk)}</div><span class="small ${L.cue ? 'muted' : 'warn-t'}">${L.cue ? esc(L.cue) : 'Noch keine Ausführungshinweise hinterlegt.'}</span></div>
    <div class="grid2"><label><span>${fromLab(L.type)}</span><input class="inp" id="f-min" name="min" inputmode="numeric" value="${esc(o.min)}"></label><label>bis<input class="inp" id="f-max" name="max" inputmode="numeric" value="${esc(o.max)}"></label></div>
    ${ggFields(L, o.gear, o.grip, { tk, crew: false })}
    <div class="ssbox"><span class="ssl">${ICON_LINK}Für beide Übungen</span><label>Runden<input class="inp" id="f-sets" name="sets" inputmode="numeric" value="${esc(S.rounds)}"></label>
      ${S.ex.some(q => (libGet(q.id) || {}).type === 'kg') ? warmSw(S.warm, false).replace('Ein Satz mit 60 % × 6 vor den Arbeitssätzen.', 'Je Übung ein Satz mit 60 % × 6 vor Runde 1.') : ''}
      <div class="ss3"><button type="button" data-act="ss-ex">${ICON.swap}<span>Übung tauschen</span></button><button type="button" data-act="ss-ab">${ICON_ABX}<span>A & B tauschen</span></button><button type="button" data-act="ss-split">${ICON_CUT}<span>Trennen</span></button></div></div>
    <div class="err" id="f-err" hidden></div><div class="sbar"><button class="btn primary" type="submit">Übernehmen</button></div></form></div>`;
}
function ssKeep() { const f = $('#ssform'); if (!f || !SSF) return; const d = new FormData(f), o = SSF.ex[SSF.tab]; Object.assign(o, { min: int(d.get('min')), max: int(d.get('max')), gear: d.get('gear') || '', grip: d.get('grip') || '' }); SSF.rounds = int(d.get('sets')); if ($('#f-warmup')) SSF.warm = $('#f-warmup').checked; }
function submitSS() {
  ssKeep(); const S = SSF, list = builder.work[builder.day].exercises, err = m => { const e = $('#f-err'); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: 'center' }); };
  if (!S.rounds || S.rounds > 10) return err('Runden: bitte eine Zahl von 1 bis 10.');
  const bad = S.ex.findIndex(o => !o.min || !o.max || o.min > o.max); if (bad >= 0) { SSF.tab = bad; ssForm(); $('#f-err').textContent = 'Bitte gib eine gültige Spanne an, z. B. 8 bis 12.'; $('#f-err').hidden = false; return; }
  const dup = S.ex.find(o => list.some(y => !S.refs.includes(y) && y.id === o.id && gripOf(y) === (o.grip || ''))); if (dup) return err(`${ssName(dup)} ist schon in diesem Trainingstag.`);
  const ss = 's' + Date.now().toString(36), two = S.ex.map(o => {
    const L = libGet(o.id), old = o.old, data = { ...(old ? clone(old) : {}), id: L.id, name: L.name, type: L.type, sets: S.rounds, min: o.min, max: o.max, step: isTimed(L.type) ? 0 : old && old.step > 0 ? old.step : 2.5, cue: L.cue, video: L.video, image: old ? old.image || '' : '', warmup: L.type === 'kg' && !!S.warm, gear: L.type === 'kg' ? o.gear : '', personal: false, muscles: musFor(L, o.grip) };
    PK.g0 = o.g0; fillGG(data, { get: k => o[k] || '' }, old, L); data.ss = ss; return data; });
  const at = list.indexOf(S.refs[0]), pos = at - list.slice(0, at).filter(x => S.refs.includes(x)).length, rest = list.filter(x => !S.refs.includes(x)); rest.splice(Math.max(0, pos), 0, ...two);
  list.splice(0, list.length, ...rest); SSF = null; PK = null; $('#modal').innerHTML = ''; markDirty(); render();
}
// Gerät und Griff aus dem Formular in die Übung schreiben. f: FormData oder { get }
function fillGG(data, f, old, L) {
  const gr = GRIPS[f.get('grip')] ? f.get('grip') : '', c = gripCanon({ ...data, gear: data.gear }, gr), crew = builder.kind === 'crew' && f.get('who') !== 'me';
  delete data.grip; delete data.mg;
  if (gr && crew && f.get('gwho') === 'me') { const b = old ? gripCanon(old, old.grip) : ''; if (b) data.grip = b; if (c !== b) data.mg = gr; } else if (c) data.grip = c;
  if (data.type !== 'kg') return;
  const g0 = PK && PK.g0, g = data.gear;
  if (old && g === g0) data.gear = old.gear || '';   // nicht angefasst: Plan bleibt, wie er ist
  else if (g && gearPref(data) && gearPref(data) !== g) addEvent('gear_pref', { exId: L.id, g, ...grKey(data) }, `${exName({ ...data, name: L.name })}: ${gearLabel(g)}`);
}
function submitExercise(form) {
  const f = new FormData(form), mode = form.dataset.mode, i = +form.dataset.i;
  const w = builder.work[builder.day], old = mode === 'add' ? null : w.exercises[i];
  const err = m => { const e = $('#f-err'); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: 'center' }); };
  const L = libGet(PK && PK.sel);
  if (!L) return err('Bitte wähle eine Übung aus der Bibliothek oder erstelle eine neue.');
  const sets = int(f.get('sets')), min = int(f.get('min')), max = int(f.get('max'));
  if (!sets || sets > 10) return err('Sätze: bitte eine Zahl von 1 bis 10.');
  if (!min || !max || min > max) return err('Bitte gib eine gültige Spanne an, z. B. 8 bis 12.');
  const gr = GRIPS[f.get('grip')] ? f.get('grip') : '';
  if (w.exercises.some((y, k) => y.id === L.id && gripOf(y) === gr && !(mode !== 'add' && k === i))) return err(gr ? `${L.name} ist mit ${gripLabel(gr)} schon in diesem Trainingstag.` : `${L.name} ist schon in diesem Trainingstag.`);
  const data = { id: L.id, name: L.name, type: L.type, sets, min, max, step: isTimed(L.type) ? 0 : old && old.step > 0 ? old.step : 2.5, cue: L.cue, video: L.video, image: old ? old.image || '' : '', warmup: L.type === 'kg' && f.get('warmup') === 'on', gear: L.type === 'kg' ? (GEAR_KEYS.includes(f.get('gear')) ? f.get('gear') : '') : '', personal: f.get('who') === 'me', muscles: musFor(L, gr) };
  fillGG(data, f, old && mode === 'edit' ? old : null, L);
  if (mode === 'edit') { const x = w.exercises[i]; delete x.grip; delete x.mg; Object.assign(x, data); }
  else if (mode === 'add') w.exercises.push(data);
  else w.exercises.splice(i, 1, { ...data, replaces: old.id, ...(old.ss && L.type !== 'ca' ? { ss: old.ss } : {}) });
  if (old && old.ss) w.exercises.forEach(y => { if (y.ss === old.ss) y.sets = sets; });   // Supersatz: Runden gelten für beide
  const hub = PK && PK.hub, hstep = hub && HUB_STEPS.indexOf(HUB_STEPS.find(x => x.d === PK.day && (x.sel === L.id || x.id === (old && old.id))));
  PK = null; $('#modal').innerHTML = ''; markDirty();
  // 3.9.9: Aus einem Vorschlag geöffnet → gleich speichern und zurück zu den Vorschlägen des Muskels
  if (hub) { savePlan(builder.day); if (hstep >= 0) { hubLockSwap(HUB_STEPS[hstep]); hubMark(hub.g, HUB_STEPS, [hstep]); } const back = () => hubMus(hub.g); window.addEventListener('hashchange', back, { once: true }); location.hash = '#start'; return; }
  render();
}
/* ---------- Einstellungen & Einrichtung ---------- */
/* ---------- Über BUILT und Rechtliches (Platzhalter, werden vor einem öffentlichen Start überarbeitet) ---------- */
function viewAbout() {
  const row = (k, l) => `<a class="row" href="#rechtliches:${k}">${l}<span class="v">›</span></a>`;
  return `<div class="about-top"><img src="${FLAME.W}" alt=""><span><b class="display" style="font-size:24px">BUILT</b><br><span class="mono small muted">Version ${APP_VERSION}</span></span></div>
    <div class="secl">Rechtliches</div>
    <div class="rows glass">${row('impressum', 'Impressum')}${row('datenschutz', 'Datenschutzerklärung')}${row('nutzung', 'Nutzungsbedingungen')}${LEGAL.report ? `<a class="row" href="mailto:${esc(LEGAL.report)}">Inhalte melden<span class="v">${esc(LEGAL.report)}</span></a>` : ''}</div>
    <div class="secl">Deine Daten</div>
    <div class="rows glass"><a class="row" href="#privatsphaere">Einwilligungen verwalten<span class="v">›</span></a><a class="row" href="#daten">Meine Daten exportieren<span class="v">›</span></a><a class="row" href="#daten" style="color:var(--danger)">Konto löschen<span class="v">›</span></a></div>
    <div class="secl">Lizenzen</div>
    <section class="card"><b>Schriften: Unbounded, Geist, Geist Mono</b><span class="small muted">SIL Open Font License 1.1. Die Schriften sind in der App enthalten und werden nicht von fremden Servern geladen.</span><a class="lnk" href="#rechtliches:lizenzen" style="align-self:flex-start">Lizenztexte anzeigen</a></section>`;
}
function viewLegal(k) {
  const who = `${esc(LEGAL.name)}${LEGAL.street ? '<br>' + esc(LEGAL.street) : ''}${LEGAL.city ? '<br>' + esc(LEGAL.city) : ''}<br>Deutschland`;
  const mail = LEGAL.mail ? `<a href="mailto:${esc(LEGAL.mail)}">${esc(LEGAL.mail)}</a>` : '–';
  const T = {
    impressum: ['Impressum', `<h3>Angaben gemäß § 5 DDG</h3><p>${who}</p>
      <h3>Kontakt</h3><p>E-Mail: ${mail}${LEGAL.phone ? `<br>Telefon: <a href="tel:${esc(LEGAL.phone.replace(/\s/g, ''))}">${esc(LEGAL.phone)}</a>` : ''}</p>
      <h3>Zentrale Kontaktstelle nach Digital Services Act</h3><p>Für Behörden und Nutzer: ${LEGAL.report ? esc(LEGAL.report) : mail}. Wir antworten auf Deutsch oder Englisch.</p>
      <h3>Inhalte melden</h3><p>Rechtswidrige Inhalte kannst du direkt in der App über „Melden“ bei einer Nachricht, einer Notiz oder einem Profil melden.</p>
      <h3>Verbraucherstreitbeilegung</h3><p>Wir sind nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.</p>
      <h3>Haftung für Inhalte</h3><p>Für Inhalte, die Nutzer teilen (Chats, Spots, Notizen, Profile), sind die jeweiligen Nutzer verantwortlich. Sobald wir von einem Rechtsverstoß erfahren, entfernen wir den Inhalt.</p>`],
    datenschutz: ['Datenschutz', `<h3>1. Verantwortlicher</h3><p>Siehe Impressum.<br>E-Mail: ${mail}</p>
      <h3>2. Welche Daten wir verarbeiten</h3><p><b>Konto:</b> E-Mail-Adresse, Anzeigename, GymBuddy-ID, optional Profilbild, Wochenziel. <b>Training:</b> Pläne, Sätze, Gewichte, Notizen, Flammen, eigene Übungen. <b>Soziales:</b> Freundschaften, Crew-Mitgliedschaft, Reaktionen, Meldungen. <b>Studio:</b> Deinen Scheibensatz teilst du nur, wenn du ihn freigibst. Leergewichte von Maschinen gehören zum Gerät im Studio: Trägst du eins ein, sieht und nutzt es deine Crew für dieselbe Maschine. <b>Passkey:</b> Richtest du einen Passkey ein, speichern wir dessen öffentlichen Schlüssel, um deine Anmeldung zu prüfen. Face ID, Fingerabdruck oder PIN bleiben auf deinem Gerät, wir bekommen sie nie. Damit der Passkey auch deinen Vault öffnet, liegt dein Vault-Schlüssel zusätzlich verschlüsselt im Konto. Öffnen kann ihn nur dein Passkey. <b>Chats, Spots und Vault</b> speichern wir nur verschlüsselt, wir können sie nicht lesen. Meldest du eine Nachricht, wird sie zur Prüfung lesbar mitgeschickt.</p>
      <h3>3. Gesundheitsdaten</h3><p>Körpergewicht und Fortschrittsbilder im Vault sind Gesundheitsdaten (Art. 9 DSGVO). Wir speichern sie nur mit deiner ausdrücklichen Einwilligung, die du jederzeit unter Einstellungen → Privatsphäre widerrufen kannst. Dein Körpergewicht sehen andere nur, wenn du es freigibst.</p>
      <h3>4. Rechtsgrundlagen</h3><p>Vertrag (Art. 6 Abs. 1 lit. b DSGVO) für Konto, Training und Buddys; Einwilligung (Art. 6 Abs. 1 lit. a, Art. 9 Abs. 2 lit. a DSGVO) für Gesundheitsdaten und Nutzungsstatistik; berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO) für Sicherheit, Missbrauchsschutz und Fehlerprotokolle ohne Inhalte.</p>
      <h3>5. Dienstleister</h3><p><b>Supabase</b> (Datenbank, Anmeldung, Dateispeicher), Server in Frankfurt am Main (EU). <b>Brevo</b> (Sendinblue GmbH, Berlin) verschickt die Anmelde-Codes per E-Mail. <b>GitHub Pages</b> (GitHub Inc., USA) liefert die App-Dateien aus; dabei verarbeitet GitHub technisch deine IP-Adresse. <b>ImprovMX</b> (ImprovMX Inc., Dover, USA) leitet E-Mails an ${esc(LEGAL.mail)} an unser Postfach weiter; die Mails werden in Frankreich (Paris) angenommen und nach der Zustellung gelöscht. Für Übermittlungen außerhalb der EU gelten die EU-Standardvertragsklauseln.</p>
      <h3>6. Speicherdauer</h3><p>Chats 30 Tage, Spots bis sie gesehen wurden, höchstens 30 Tage. Nutzungsstatistik 90 Tage, Fehlerprotokolle 30 Tage. Trainingsdaten, bis du sie oder dein Konto löschst. Nach einem Löschantrag wird dein Konto nach 30 Tagen endgültig gelöscht.</p>
      <h3>7. Kein Tracking</h3><p>Keine Werbung, keine fremden Analyse-Tools, keine Weitergabe an Dritte. Die Nutzungsstatistik ist freiwillig und pseudonym: Sie nutzt eine zufällige Kennung je Gerät, die nicht mit deinem Konto gespeichert wird, und enthält keine Namen und keine Inhalte.</p>
      <h3>8. Deine Rechte</h3><p>Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit (Export unter „Deine Daten“), Widerspruch und Widerruf von Einwilligungen. Du kannst dich bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel beim Unabhängigen Landeszentrum für Datenschutz Schleswig-Holstein.</p>
      <h3>9. Auf deinem Gerät</h3><p>BUILT speichert deine Anmeldung, deine Einstellungen, deinen Verlauf und noch nicht gesendete Einträge im Speicher der App auf deinem Handy, damit sie auch offline funktioniert. Vault-Bilder liegen dort nur verschlüsselt. Das ist für die App technisch notwendig (§ 25 Abs. 2 Nr. 2 TDDDG). Beim Abmelden werden Anmeldung und Verlauf vom Handy entfernt.</p><h3>10. Mindestalter</h3><p>BUILT ist erst ab 16 Jahren. Bei der Anmeldung bestätigst du dein Alter.</p>`],
    nutzung: ['Nutzungs&shy;bedingungen', `<h3>Respekt</h3><p>Keine Beleidigungen, keine Hetze, keine verbotenen Symbole oder Kürzel, weder im Namen noch in Chats, Notizen oder Spots.</p>
      <h3>Melden und Sperren</h3><p>Gemeldete Inhalte werden geprüft. Wer gegen die Regeln verstößt, kann gesperrt werden.</p>
      <h3>Training</h3><p>BUILT ersetzt keine Trainer- oder ärztliche Beratung. Du trainierst auf eigene Verantwortung.</p>
      <h3>Konto</h3><p>Ab 16 Jahren. Ein Konto pro Person. Du kannst es jederzeit unter „Deine Daten“ löschen.</p>`],
    lizenzen: ['Lizenzen', `<h3>Unbounded</h3><p>Copyright The Unbounded Project Authors. SIL Open Font License 1.1.</p>
      <h3>Geist und Geist Mono</h3><p>Copyright The Geist Project Authors. SIL Open Font License 1.1.</p>
      <h3>supabase-js</h3><p>Copyright Supabase. MIT License.</p>
      <h3>QR Code Generator</h3><p>Copyright (c) 2009 Kazuhiko Arase. MIT License. „QR Code“ ist eine eingetragene Marke der DENSO WAVE INCORPORATED.</p>
      <h3>jsQR</h3><p>Copyright Cosmo Wolfe. Apache License 2.0.</p>
      <p>Die vollständigen Lizenztexte liegen der App in den Ordnern „fonts“ und „vendor“ bei.</p>`]
  };
  const x = T[k] || T.impressum;
  return `<h1 class="display" style="font-size:30px">${x[0]}</h1>${x[1]}`;
}
// 3.9: Einstellungen · Gewicht (Einheit, Stangen, Scheibensatz, Leergewichte)
let SET_EDIT = '';
// 3.9.3: Geräte mit Leergewicht in meinen Plänen: die Smith-Maschine (ein Wert) und jede Maschine mit Scheiben
function emptyDevices() {
  const m = new Map();
  ['crew', 'mine'].forEach(k => { try { const pl = planOf(cfg.me, k); pdays(cfg.me, k).forEach(d => ((pl[d] || {}).exercises || []).forEach(x => { if (!usesEmpty(x)) return; const key = emptyKey(x); if (!m.has(key)) m.set(key, { key, name: key === '_smith' ? 'Smith-Maschine' : x.name, x }); })); } catch (e) {} });
  return [...m.values()].sort((a, b) => (a.key === '_smith' ? -1 : b.key === '_smith' ? 1 : 0));
}
// 3.11.4: Zeile „Mein Studio“ in den Einstellungen ohne Anzahl (Manu 27.12.); offene Leergewichte zeigt der Punkt
const studioOpen = () => emptyDevices().some(dv => { const e = emptyOf(dv.key); return !(e && e.kg != null); });
function gearSettings() {
  const u = unitAll(), s = st(), own = s.plates[cfg.me], pi = platesInfo(), pset = myPlates(u);
  const ed = k => SET_EDIT === k ? `<div class="redit"><span class="field"><input id="se-in" inputmode="decimal" autocomplete="off" value="${esc(k.startsWith('bar:') ? fmtIn(roundU(toU(barW(k.slice(4)), u), u)) : (() => { const e = emptyOf(k.slice(3)); return e && e.kg != null ? fmtIn(roundU(toU(e.kg, u), u)) : ''; })())}" placeholder="${k.startsWith('ew:') ? 'unbekannt' : ''}" aria-label="Gewicht in ${u}"><span>${u}</span></span><button type="button" class="btn small primary" data-act="set-save" data-k="${esc(k)}">Fertig</button></div>` : '';
  const row = (k, ic, lab, val) => `<button class="row${SET_EDIT === k ? ' open' : ''}" data-act="set-edit" data-k="${esc(k)}" aria-expanded="${SET_EDIT === k}"><span class="rgi">${ICON[ic] || ic}</span><span class="rlab">${lab}</span><span class="v">${val}</span><span class="rpen">${ICON.pen12}</span></button>${ed(k)}`;
  const bars = ['lh', 'sz'].map(k => row('bar:' + k, gearIco(k), esc((GEAR.find(z => z[0] === k) || [0, k])[1]), fmtU(barW(k), u))).join('');
  const pms = emptyDevices().map(dv => { const e = emptyOf(dv.key); return row('ew:' + dv.key, 'gMa', esc(dv.name), e && e.kg != null ? `<span style="white-space:nowrap">${fmtU(e.kg, u)}${e.by && e.by !== cfg.me ? ' · ' + nm(e.by) : ''}</span>` : '<span class="unk">unbekannt</span>'); }).join('');
  const shared = own ? own.share : true;
  return `<h1 class="display" style="font-size:30px">Mein Studio</h1>
    ${hasCrew() ? `<section class="card"><label class="tgl" style="display:flex;align-items:center;justify-content:space-between;gap:12px;font-weight:600;cursor:pointer"><span>Mit meiner Crew teilen</span><input type="checkbox" role="switch" id="share-plates" ${shared ? 'checked' : ''}><i aria-hidden="true"></i></label><span class="small muted">Deine Crew sieht deinen Scheibensatz und kann ihn übernehmen. Leergewichte teilt BUILT immer, damit Vergleiche stimmen.</span></section>` : ''}
    <div class="secl">Gewicht</div>
    <div class="rows glass"><div class="row">Einheit<span class="v" style="margin-left:auto"><span class="seg useg" role="group" aria-label="Einheit"><button type="button" data-act="unit-set" data-v="kg" aria-pressed="${u === 'kg'}">kg</button><button type="button" data-act="unit-set" data-v="lb" aria-pressed="${u === 'lb'}">lb</button></span></span></div>${bars}</div>
    <div class="secl">Scheibensatz</div>
    <section class="card">
      <span class="small muted">Welche Scheiben gibt es in deinem Studio? BUILT legt Vorschläge nur aus diesen Scheiben.${pi.from ? ` Gerade gilt der Satz von ${nm(pi.from)}.` : ''}</span>
      <div class="platechips" role="group" aria-label="Scheiben in ${u}">${PLATES_ALL[u].map(p => `<button type="button" class="pchip" data-act="plate-tg" data-v="${p}" aria-pressed="${pset.includes(p)}">${fmtN(p)}</button>`).join('')}</div>
</section>
    <div class="secl">Leergewichte</div>
    <div class="rows glass">${pms || '<div class="row"><span class="small muted">Noch keine Smith-Maschine oder Maschine mit Scheiben in deinen Plänen.</span></div>'}</div>`;
}
function savePlates(u, list, share) {
  const own = st().plates[cfg.me], cur = { kg: myPlates('kg'), lb: myPlates('lb') };
  if (list) cur[u] = list;
  const sh = share !== undefined ? share : own ? own.share : hasCrew();
  addEvent('plates', { kg: cur.kg, lb: cur.lb, share: sh }, 'Scheibensatz', { private: !sh });
}
function viewSettings() {
  const hasVault = !!vmeta();
  return `<h1 class="display" style="font-size:30px">Einstellungen</h1>
    <div class="secl">Profil</div>
    <div class="rows glass"><label class="row" style="min-height:72px">${avatar(cfg.me, 46)}<span style="display:flex;flex-direction:column"><b>${nm(cfg.me)}</b><span class="small muted">Profilbild sehen deine Buddies</span></span><span class="v" style="color:var(--fg);font-family:var(--body);font-weight:600;flex:none">Ändern</span><input type="file" id="av-file2" accept="image/*" hidden></label>
      <button class="row" data-act="kurz-open">Kürzel im Kalender<span class="v">${esc(kurzMap()[cfg.me] || '–')}${(PROFILES[cfg.me] || {}).kurz ? '' : ' · automatisch'}</span></button><button class="row" data-act="aim-open">Ziel<span class="v">${AIM_NAME[aimOf()]} ›</span></button>${expOf() ? `<div class="row">Erfahrung<span class="v">${EXP_NAME[expOf()]}</span></div>` : ''}
      <a class="row" href="#studio"><span style="display:flex;flex-direction:column;gap:3px;min-width:0"><span style="display:flex;align-items:center;gap:8px">Mein Studio${studioOpen() ? '<i aria-label="Leergewicht offen" style="width:7px;height:7px;border-radius:50%;background:var(--m);flex:none"></i>' : ''}</span><span class="small muted">Gewichte, Scheiben</span></span><span class="v" style="margin-left:auto">›</span></a></div>
    <div class="secl">Vault</div>
    <div class="rows glass">
      ${hasVault ? `<button class="row" data-act="v-change">Vault-Code ändern<span class="v">• • • •</span></button>
      <button class="row" data-act="v-showkey">Wiederherstellungsschlüssel<span class="v"${vmeta().saved ? '' : ' style="color:var(--warn)"'}>${vmeta().saved ? 'anzeigen' : 'noch nicht notiert'}</span></button>
      <div class="row">Sicherung im Konto<span class="v">${vaultCloudText()}</span></div>
      <a class="row" href="#vault-wiederherstellen">Anderer Schlüssel<span class="v">ersetzen</span></a>` : `<a class="row" href="#vault">Vault einrichten<span class="v">Code festlegen</span></a>
      <a class="row" href="#vault-wiederherstellen">Vault wiederherstellen<span class="v">mit Schlüssel</span></a>`}
    </div>
    <div class="secl">Konto</div>
    <div class="rows glass">
      <div class="row">E-Mail<span class="v">${esc(LS.get('acct.email', '') || '–')}</span></div>
      ${pkRow()}
      ${PROFILES[cfg.me] && PROFILES[cfg.me].buddy_id ? `<button class="row" data-act="acct-copy">Buddy-ID<span class="v mono">#${esc(PROFILES[cfg.me].buddy_id)}</span></button>` : ''}
      <label class="row tgl" style="cursor:pointer"><span>Körpergewicht mit Buddys teilen</span><input type="checkbox" role="switch" id="share-w" ${(PROFILES[cfg.me] || {}).share_weight ? 'checked' : ''}><i aria-hidden="true"></i></label>
    </div>
    ${ACCESS && ACCESS.admin ? `<div class="secl">Testphase</div><div class="rows glass"><a class="row" href="#einladungen">Einladungen<span class="v">${INV.list ? `${INV.list.filter(x => !x.used_at && new Date(x.expires_at) > Date.now()).length} offen` : '›'}</span></a></div>` : ''}
    <div class="secl">Daten und Hilfe</div>
    <div class="rows glass"><a class="row" href="#privatsphaere">Privatsphäre<span class="v">›</span></a><a class="row" href="#daten">Deine Daten<span class="v">Export, Löschen</span></a><a class="row" href="#feedback">Feedback geben<span class="v">›</span></a></div>
    <div class="secl">Über BUILT</div>
    <div class="rows glass"><a class="row" href="#ueber">Impressum, Datenschutz, Lizenzen<span class="v">Version ${APP_VERSION}</span></a></div>
    <button class="btn danger" data-act="logout-ask" style="margin-top:4px">Abmelden</button>`;
}
const musOpen = new Set();
document.addEventListener('toggle', e => { const d = e.target; if (d && d.matches && d.matches('details.mus')) { if (d.open) musOpen.add(d.dataset.ex); else musOpen.delete(d.dataset.ex); } }, true);
function vaultCloudText() {
  const m = vmeta(), c = vcloud();
  if (!m || m.v !== 2) return 'nach dem nächsten Öffnen';
  if (vaultSyncing) return 'läuft …';
  if (!c) return 'noch nicht gesichert';
  if (c.err) return c.err === 'network' || c.err === 'offline' ? 'offline, folgt' : 'zuletzt fehlgeschlagen';
  return `${c.n} ${c.n === 1 ? 'Bild' : 'Bilder'} · ${fmtDate(c.at)}, ${fmtTime(c.at)}`;
}
/* ---------- Passkey (ab 3.9.5) ----------
   Anmelden ohne Code: Supabase prüft den Passkey (zweistufig: Anfrage holen, selbst ans Handy stellen, Antwort prüfen).
   Dabei fragt BUILT über die PRF-Erweiterung zusätzlich ein Geheimnis ab, das nur dieser Passkey liefert und das das Handy
   nie verlässt. Damit öffnet sich das „Schloss“: je Passkey ein Schlüsselpaar (ECDH P-256). Der öffentliche Teil liegt im
   Konto (Vault-Sicherung, Eintrag „k-pk.…“), der private nur mit dem Geheimnis verschlüsselt. Ist der Vault offen, legt
   BUILT den Vault-Schlüssel still in jedes Schloss, das ihn noch nicht hat. Eine Passkey-Anmeldung öffnet so auch Vault
   und Chats, auf jedem Gerät mit demselben Passwortmanager. Ohne PRF (z. B. Firefox Android) klappt nur die Anmeldung. */
const PK_SALT = new TextEncoder().encode('BUILT vault v1');
const pkOK = () => !!(window.PublicKeyCredential && navigator.credentials && sb.auth.passkey);
const b64ue = buf => b64e(new Uint8Array(buf)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64ud = s => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return b64d(s).buffer; };
function pkCreateOpts(o) {
  if (PublicKeyCredential.parseCreationOptionsFromJSON) return PublicKeyCredential.parseCreationOptionsFromJSON(o);
  return Object.assign({}, o, { challenge: b64ud(o.challenge), user: Object.assign({}, o.user, { id: b64ud(o.user.id) }), excludeCredentials: (o.excludeCredentials || []).map(c => Object.assign({}, c, { id: b64ud(c.id) })) });
}
function pkGetOpts(o) {
  if (PublicKeyCredential.parseRequestOptionsFromJSON) return PublicKeyCredential.parseRequestOptionsFromJSON(o);
  return Object.assign({}, o, { challenge: b64ud(o.challenge), allowCredentials: (o.allowCredentials || []).map(c => Object.assign({}, c, { id: b64ud(c.id) })) });
}
// Antworten für Supabase. Das PRF-Ergebnis bleibt bewusst auf dem Handy (clientExtensionResults leer).
const pkRegJSON = c => ({ id: c.id, rawId: c.id, type: 'public-key', authenticatorAttachment: c.authenticatorAttachment || undefined, clientExtensionResults: {},
  response: { attestationObject: b64ue(c.response.attestationObject), clientDataJSON: b64ue(c.response.clientDataJSON), transports: c.response.getTransports ? c.response.getTransports() : undefined } });
const pkAuthJSON = c => ({ id: c.id, rawId: c.id, type: 'public-key', authenticatorAttachment: c.authenticatorAttachment || undefined, clientExtensionResults: {},
  response: { authenticatorData: b64ue(c.response.authenticatorData), clientDataJSON: b64ue(c.response.clientDataJSON), signature: b64ue(c.response.signature), userHandle: c.response.userHandle ? b64ue(c.response.userHandle) : undefined } });
const pkPrf = c => { try { const r = c.getClientExtensionResults().prf; return r && r.results && r.results.first ? new Uint8Array(r.results.first) : null; } catch (e) { return null; } };
const pkRowId = credId => 'k-pk.' + String(credId).slice(0, 24);
async function pkAes(bytes, info) {
  const base = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('built-passkey-v1'), info: new TextEncoder().encode(info) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const pkTag = async raw => b64e(new Uint8Array(await crypto.subtle.digest('SHA-256', raw))).slice(0, 12);
// Schloss zu einem Passkey anlegen (falls es fehlt). Braucht das PRF-Geheimnis, nicht den Vault.
async function pkLock(uid, credId, prf) {
  const id = pkRowId(credId);
  const cur = await sb.from('vault').select('id').eq('user_id', uid).eq('id', id).maybeSingle();
  if (cur.error) throw sbErr(cur.error);
  if (cur.data) return;
  const kp = await crypto.subtle.generateKey(ECDH_P, true, ['deriveBits']);
  const pub = b64e(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  const enc = await encJSON(await pkAes(prf, 'schloss'), await crypto.subtle.exportKey('jwk', kp.privateKey));
  const r = await sb.from('vault').upsert({ user_id: uid, id, created: new Date().toISOString(), body: JSON.stringify({ id, pub, iv: enc.iv, ct: b64e(enc.ct) }) }, { onConflict: 'user_id,id' });
  if (r.error) throw sbErr(r.error);
  pkSeal();
}
// Mit offenem Vault: den Vault-Schlüssel in jedes Schloss legen, das ihn (in dieser Fassung) noch nicht hat. Ohne Face ID.
let pkSealing = null;
function pkSeal() {
  if (!VAULT.raw || !cfg.me || cfg.key !== 'supabase' || pkSealing) return pkSealing;
  const raw = VAULT.raw, me = cfg.me;
  pkSealing = (async () => {
    try {
      const tag = await pkTag(raw);
      const r = await sb.from('vault').select('id,body').eq('user_id', me).like('id', 'k-pk.%');
      if (r.error || !r.data) return;
      for (const row of r.data) {
        const b = JSON.parse(row.body);
        if (b.seal && b.seal.tag === tag) continue;
        const eph = await crypto.subtle.generateKey(ECDH_P, true, ['deriveBits']);
        const pub = await crypto.subtle.importKey('raw', b64d(b.pub), ECDH_P, false, []);
        const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, eph.privateKey, 256));
        const enc = await encBytes(await pkAes(bits, 'vault'), raw);
        b.seal = { tag, epub: b64e(new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey))), iv: enc.iv, ct: b64e(enc.ct) };
        await sb.from('vault').update({ body: JSON.stringify(b) }).eq('user_id', me).eq('id', row.id);
      }
    } catch (e) { /* beim nächsten Öffnen erneut */ } finally { pkSealing = null; }
  })();
  return pkSealing;
}
// Nach einer Passkey-Anmeldung: Vault-Schlüssel aus dem Schloss holen (oder null)
async function pkOpen(uid, credId, prf) {
  const r = await sb.from('vault').select('body').eq('user_id', uid).eq('id', pkRowId(credId)).maybeSingle();
  if (r.error || !r.data) return null;
  try {
    const b = JSON.parse(r.data.body); if (!b.seal) return null;
    const jwk = await decJSON(await pkAes(prf, 'schloss'), b.iv, b64d(b.ct));
    const priv = await crypto.subtle.importKey('jwk', jwk, ECDH_P, false, ['deriveBits']);
    const epub = await crypto.subtle.importKey('raw', b64d(b.seal.epub), ECDH_P, false, []);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: epub }, priv, 256));
    return await decBytes(await pkAes(bits, 'vault'), b.seal.iv, b64d(b.seal.ct));
  } catch (e) { return null; }
}
// Passkey einrichten (angemeldet). Liefert true, wenn er gespeichert ist.
async function pkRegister(uid) {
  const s = await sb.auth.passkey.startRegistration();
  if (s.error) throw s.error;
  const pk = pkCreateOpts(s.data.options);
  pk.extensions = Object.assign({}, pk.extensions, { prf: { eval: { first: PK_SALT } } });
  const c = await navigator.credentials.create({ publicKey: pk });
  const v = await sb.auth.passkey.verifyRegistration({ challengeId: s.data.challenge_id, credential: pkRegJSON(c) });
  if (v.error) throw v.error;
  LS.set('pk.has.' + uid, true); LS.set('pk.offer', false);
  const prf = pkPrf(c);   // iPhone liefert das Geheimnis schon beim Einrichten, Android oft erst bei der ersten Anmeldung
  if (prf) { try { await pkLock(uid, c.id, prf); } catch (e) { /* folgt bei der nächsten Passkey-Anmeldung */ } }
  return true;
}
// Mit Passkey anmelden. mediation 'conditional' = Vorschlag über der Tastatur. Liefert { uid, raw } (raw = Vault-Schlüssel oder null).
let pkAbort = null;
async function pkLogin(mediation) {
  if (pkAbort) { try { pkAbort.abort(); } catch (e) {} }
  const ac = new AbortController(); pkAbort = ac;
  const s = await sb.auth.passkey.startAuthentication({ options: {} });
  if (s.error) throw s.error;
  const pk = pkGetOpts(s.data.options);
  pk.extensions = Object.assign({}, pk.extensions, { prf: { eval: { first: PK_SALT } } });
  const c = await navigator.credentials.get({ publicKey: pk, signal: ac.signal, ...(mediation ? { mediation } : {}) });
  if (pkAbort === ac) pkAbort = null;
  const v = await sb.auth.passkey.verifyAuthentication({ challengeId: s.data.challenge_id, credential: pkAuthJSON(c) });
  if (v.error) throw v.error;
  const { data: u } = await sb.auth.getUser(); const uid = u && u.user && u.user.id;
  if (!uid) throw new Error('Anmeldung fehlgeschlagen');
  LS.set('pk.has.' + uid, true);
  const prf = pkPrf(c); let raw = null;
  if (prf) { try { raw = await pkOpen(uid, c.id, prf); if (!raw) await pkLock(uid, c.id, prf); } catch (e) { /* Anmeldung zählt trotzdem */ } }
  return { uid, raw };
}
// Vorschlag über der Tastatur auf dem E-Mail-Screen (wenn der Browser das kann)
async function pkConditional() {
  try {
    if (!pkOK() || !PublicKeyCredential.isConditionalMediationAvailable || !(await PublicKeyCredential.isConditionalMediationAvailable())) return;
    const res = await pkLogin('conditional');
    await onbPasskeyDone(res);
  } catch (e) { /* abgebrochen oder ersetzt */ }
}
async function onbPasskeyDone(res) {
  ONB.busy = true; ONB.err = ''; ONB.pk = res; render();
  try { await onbAfterLogin(); } catch (e) { ONB.busy = false; ONB.err = sbMsg(e); render(); }
}
// Einstellungen: Zeile im Konto
function pkRow() {
  if (!pkOK()) return '';
  return LS.get('pk.has.' + cfg.me, false) ? `<div class="row">Passkey<span class="v">eingerichtet</span></div>` : `<button class="row" data-act="pk-setup">Passkey<span class="v">Einrichten ›</span></button>`;
}
// Start: einmalige Karte nach einer Anmeldung mit Code
function pkCard() {
  if (!pkOK() || !LS.get('pk.offer', false) || LS.get('pk.has.' + cfg.me, false)) return '';
  return `<section class="card glass pkcard"><span class="pkcard-ic">${ICON.passkey.replace(/18/g, '30')}</span><span class="pkcard-tx"><span style="display:flex;flex-direction:column"><b>Passkey einrichten?</b><span class="small muted">Beim nächsten Mal bist du ohne Code sofort drin.</span></span><span style="display:flex;gap:8px"><button class="btn small primary" data-act="pk-setup" style="width:auto;padding:0 16px">Einrichten</button><button class="btn small ghost" data-act="pk-later" style="width:auto;padding:0 16px">Nicht jetzt</button></span></span></section>`;
}
const pkErrText = e => (e && e.name === 'NotAllowedError') || /abort/i.test(String(e && (e.name || e.message))) ? '' : 'Das hat nicht geklappt. Bitte später noch einmal.';
/* ---------- Anmeldung (ab 3.0) ----------
   Willkommen → E-Mail (oder Passkey) → 6-stelliger Code → (Testphase: Einladung) → Zu dir → Wochenziel → Datenschutz
   → Passkey einrichten → Buddy-ID. Bestehende Konten überspringen das Onboarding und landen nach „Chats entsperren“ auf Start.
   Der Fortschritt liegt in ONB und überlebt ein Neuladen. Fertig ist man, wenn cfg.me gesetzt ist. */
const ONB = Object.assign({ step: 'welcome', email: '', code: '', err: '', busy: false, legacy: null, name: '', goal: 3, ok: false, age: false, buddy: '', post: false, queue: [], pk: null, pin: '', pin1: '' }, LS.get('onb', {}));
if (['invok', 'claim', 'claimok', 'unlock', 'rkey', 'newpin', 'age'].includes(ONB.step)) ONB.step = ONB.uid ? 'profile' : 'welcome';   // alte bzw. nur flüchtige Schritte
const onbSave = () => LS.set('onb', { step: ONB.step, email: ONB.email, name: ONB.name, goal: ONB.goal, aim: ONB.aim, exp: ONB.exp, back: ONB.back, buddy: ONB.buddy, inv: ONB.inv, inviter: ONB.inviter, uid: ONB.uid });
const onbGo = step => { ONB.step = step; ONB.err = ''; ONB.busy = false; ONB.pin = ''; onbSave(); render(); setTimeout(() => { const i = $('#onb-in'); if (i) i.focus(); }, 60); if (step === 'email') pkConditional(); };
// 2.2.1-Gerät: cfg.me war ein Name („Manu“). Alte Einstellungen für die Übernahme beiseitelegen.
(() => { if (cfg.me && cfg.me.length < 20) { LS.set('legacy.cfg', { name: cfg.me, url: cfg.url, key: cfg.key }); cfg = { me: null }; LS.set('cfg', cfg); } })();
const onbSegs = (n, total = 6) => `<div class="segs" role="progressbar" aria-label="Schritt ${n} von ${total}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${n - 1}">${Array.from({ length: total }, (_, i) => `<i class="${i + 1 < n ? 'on' : i + 1 === n ? 'cur' : ''}"></i>`).join('')}</div>`;
// 7 Schritte, mit Einladungsschritt 8; ab „Zu dir“ verschiebt sich die Zählung dann um eins. Ohne Passkey-Unterstützung einer weniger.
const onbTotal = () => (pkOK() ? 9 : 8) + (ONB.inv ? 1 : 0);   // 3.10: + Ziel und Erfahrung
const onbHead = (back, n) => `<div class="onb-head">${back ? `<button class="iconbtn" data-act="onb-back" data-v="${back}" aria-label="Zurück">${ICON.left}</button>` : ''}${n ? onbSegs(ONB.inv && n >= 3 ? n + 1 : n, onbTotal()) : '<span style="flex:1"></span>'}</div>`;
const onbErr = () => ONB.err ? `<div class="err" role="alert">${esc(ONB.err)}</div>` : '';
const onbBtn = (act, label, dis) => `<button class="btn primary" data-act="${act}" ${dis || ONB.busy ? 'disabled' : ''}>${ONB.busy ? 'Moment …' : label}</button>`;
function viewSetup() {
  const s = ONB.step;
  if (s === 'welcome') return `<div class="onb onb-welcome"><div class="onb-body center">
      <img src="flammen/flamme-hero-woche.webp" alt="" class="onb-hero"><h1 class="display" style="font-size:64px;letter-spacing:-.04em">BUILT</h1>
      <p class="muted" style="margin:0;max-width:280px">Trainiere mit deiner Crew. Halte jeden Satz fest. Halte die Flamme am Brennen.</p></div>
    <div class="onb-cta"><button class="btn primary" data-act="onb-go" data-v="email">Los geht's</button>
      <div class="onb-legal"><a href="#rechtliches:impressum">Impressum</a><a href="#rechtliches:datenschutz">Datenschutz</a></div></div></div>`;
  if (s === 'email') return `<div class="onb">${onbHead('welcome', 1)}<div class="onb-body">
      <h1 class="display">Wie lautet deine E-Mail?</h1><p class="muted" style="margin:-8px 0 0">Deine Adresse sieht niemand außer dir, auch deine Freunde nicht.</p>
      <label class="lbl"><input class="inp" id="onb-in" type="email" placeholder="E-Mail-Adresse" aria-label="E-Mail-Adresse" value="${esc(ONB.email)}" autocomplete="username webauthn" inputmode="email" autocapitalize="off" spellcheck="false" data-onb="email"></label>${onbErr()}</div>
    <div class="onb-cta">${onbBtn('onb-send', 'Code senden')}${pkOK() ? `<div class="onb-links" style="justify-content:center"><button class="lnk pklink" data-act="onb-pk" ${ONB.busy ? 'disabled' : ''}>Ich habe einen Passkey${ICON.passkey}</button></div>` : ''}</div></div>`;
  if (s === 'code') return `<div class="onb">${onbHead('email', 2)}<div class="onb-body">
      <h1 class="display">Code eingeben</h1><p class="muted" style="margin:-8px 0 0">Wir haben einen Code an <b style="color:var(--fg)">${esc(ONB.email)}</b> geschickt. Er ist 10 Minuten gültig.</p>
      <label class="otpwrap"><span class="otpboxes" aria-hidden="true">${Array.from({ length: 6 }, (_, i) => `<span class="codebox${i === ONB.code.length ? ' cur' : ''}">${esc(ONB.code[i] || '')}</span>`).join('')}</span>
        <input id="onb-in" class="otp" data-onb="code" value="${esc(ONB.code)}" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="6-stelliger Code" ${ONB.busy ? 'disabled' : ''}></label>${ONB.busy ? '<p class="small muted" style="margin:0">Prüfe Code …</p>' : onbErr()}
      <div class="onb-links"><button class="lnk" data-act="onb-send">Code erneut senden</button><button class="lnk" data-act="onb-go" data-v="email">Andere E-Mail</button></div></div></div>`;
  if (s === 'invite') return viewInvite();
  if (s === 'profile') { const n = ONB.name.trim(), okN = nameOk(ONB.name);
    return `<div class="onb">${onbHead('', 3)}<div class="onb-body">
      <h1 class="display">Zu dir</h1>
      <div class="pf" style="align-self:center">${avatarBig()}</div>
      <label class="lbl">Dein Name<input class="inp" id="onb-in" data-onb="name" value="${esc(ONB.name)}" maxlength="24" autocomplete="nickname"></label>
      <p class="small ${n && !okN ? 'err' : 'muted'}" style="margin:-6px 0 0">${n && !okN ? 'Nur Buchstaben und Zahlen, 2 bis 24 Zeichen, höchstens ein Leerzeichen.' : 'So sehen dich deine Buddys. Buchstaben und Zahlen, ein Leerzeichen ist erlaubt.'}</p>${onbErr()}</div>
    <div class="onb-cta"><p>Name und Bild kannst du später jederzeit im Profil ändern.</p>${onbBtn('onb-name', 'Weiter', !okN)}</div></div>`; }
  // 3.10: Ziel und Erfahrung (Designs ANM-15 bis ANM-22, freigegeben 21.12.)
  if (s === 'aim') return `<div class="onb">${onbHead('profile', 4)}<div class="onb-body"><h1 class="display">Dein Ziel</h1><p class="muted" style="margin:-8px 0 0">Danach richten sich Wiederholungen, Pausen und Steigerung. Nur für dich, deine Crew trainiert trotzdem mit dir.</p>
      <div class="aim" role="radiogroup" aria-label="Dein Ziel">${AIM_KEYS.map(k => `<button role="radio" aria-checked="${k === ONB.aim}" class="aimb${k === ONB.aim ? ' on' : ''}" data-act="onb-aim" data-v="${k}"><span class="ai">${AIM_ICON[k]}</span><span class="t"><b>${AIM_NAME[k]}</b><span class="small muted">${AIM_DESC[k]}</span></span></button>`).join('')}</div>${onbErr()}</div>
    <div class="onb-cta"><p>Du kannst dein Ziel jederzeit in den Einstellungen ändern.</p>${onbBtn('onb-go', 'Weiter', !AIM_KEYS.includes(ONB.aim)).replace('data-act="onb-go"', 'data-act="onb-go" data-v="exp"')}</div></div>`;
  if (s === 'exp') { const a = AIM_KEYS.includes(ONB.aim) ? ONB.aim : 'muskel';
    return `<div class="onb">${onbHead('aim', 5)}<div class="onb-body"><span class="aimtag">${AIM_ICON[a]}Ziel: ${AIM_NAME[a]}</span><h1 class="display">Deine Erfahrung</h1><p class="muted" style="margin:-8px 0 0">So finden wir in den ersten Trainings schneller ${AIM_FIND[a]}.</p>
      <p class="lbq">Wie lange trainierst du schon?</p>
      <div class="expq" role="radiogroup" aria-label="Wie lange trainierst du schon?">${EXP_KEYS.map(k => `<button role="radio" aria-checked="${k === ONB.exp}" class="wzb${k === ONB.exp ? ' on' : ''}" data-act="onb-exp" data-v="${k}">${EXP_NAME[k]}</button>`).join('')}</div>
      ${ONB.exp && ONB.exp !== 'neu' ? `<label class="row tgl" style="cursor:pointer"><span style="display:flex;flex-direction:column;gap:2px"><span style="font-weight:600">Ich steige nach einer Pause wieder ein</span><span class="small muted">${ONB.back ? 'Wir starten leichter und steigern schneller.' : 'Du trainierst gerade regelmäßig.'}</span></span><input type="checkbox" role="switch" data-onb="back" ${ONB.back ? 'checked' : ''}><i aria-hidden="true"></i></label>` : ''}${onbErr()}</div>
      <div class="onb-cta">${onbBtn('onb-expok', 'Weiter', !EXP_KEYS.includes(ONB.exp))}</div></div>`; }
  if (s === 'goal') return `<div class="onb">${onbHead('exp', 6)}<div class="onb-body">
      <h1 class="display" style="font-size:min(40px,12vw)">Dein<br>Wochenziel</h1>
      <div class="onb-goal"><img src="flammen/flamme-hero-woche.webp" alt=""><p class="muted">Schaffst du <b style="color:var(--fg)">${ONB.goal === 1 ? '1 Training' : ONB.goal + ' Trainings'}</b> in einer Woche, gibt es die Wochenflamme. Du kannst dein Ziel jederzeit im Profil ändern.</p></div>
      <div class="wz" role="radiogroup" aria-label="Trainings pro Woche">${[1, 2, 3, 4, 5, 6].map(k => `<button role="radio" aria-checked="${k === ONB.goal}" class="wzb${k === ONB.goal ? ' on' : ''}" data-act="onb-goal" data-v="${k}">${k}</button>`).join('')}</div>${onbErr()}</div>
    <div class="onb-cta">${onbBtn('onb-goalok', 'Weiter')}</div></div>`;
  if (s === 'privacy') return `<div class="onb">${onbHead('goal', 7)}<div class="onb-body">
      <h1 class="display">Deine Daten bleiben deine</h1>
      <section class="card onb-facts"><div><b>Gespeichert in der EU.</b> <span class="muted">Server in Frankfurt.</span></div><div><b>Chats, Spots und Vault verschlüsselt.</b> <span class="muted">Nur du und die Empfänger können sie lesen.</span></div><div><b>Kein Tracking, keine Werbung.</b></div><div><b>Export und Löschen</b> <span class="muted">jederzeit in den Einstellungen.</span></div></section>
      <p class="small muted" style="margin:0">Körpergewicht und Vault-Bilder gelten als Gesundheitsdaten. Dafür fragen wir dich gesondert, sobald du sie zum ersten Mal nutzt.</p>
      <label class="chk onb-chk"><input type="checkbox" data-onb="ok" ${ONB.ok ? 'checked' : ''}><span>Ich habe die <a href="#rechtliches:datenschutz">Datenschutzerklärung</a> und die <a href="#rechtliches:nutzung">Nutzungsbedingungen</a> gelesen und bin einverstanden.</span></label>
      <label class="chk onb-chk"><input type="checkbox" data-onb="age" ${ONB.age ? 'checked' : ''}><span>Ich bin mindestens 16 Jahre alt.</span></label>${onbErr()}</div>
    <div class="onb-cta"><p>Danach bekommst du deine GymBuddy-ID.</p>${onbBtn('onb-privacy', 'Konto erstellen', !ONB.ok || !ONB.age)}</div></div>`;
  if (s === 'passkey') return `<div class="onb">${onbHead('', 8)}<div class="onb-body">
      <h1 class="display">Schneller zurück</h1><p class="muted" style="margin:-8px 0 0">Wirst du einmal abgemeldet, bist du mit deinem Passkey sofort wieder drin. Ohne Code, ohne Passwort.</p>
      <section class="card glass pkinfo"><span class="pkcard-ic">${ICON.passkey.replace(/18/g, '34')}</span><span style="display:flex;flex-direction:column"><b>Passkey für BUILT</b><span class="small muted">Freigabe mit Face ID, Fingerabdruck oder PIN. Gilt auf all deinen Geräten.</span></span></section>${onbErr()}</div>
    <div class="onb-cta"><button class="btn ghost" data-act="onb-go" data-v="buddy" ${ONB.busy ? 'disabled' : ''}>Später</button><button class="btn primary" data-act="onb-pkset" ${ONB.busy ? 'disabled' : ''}>${ONB.busy ? 'Moment …' : ICON.passkey + 'Passkey einrichten'}</button></div></div>`;
  if (s === 'buddy') return `<div class="onb">${onbHead('', pkOK() ? 9 : 8)}<div class="onb-body">
      <h1 class="display">Deine GymBuddy-ID</h1><p class="muted" style="margin:0">Damit finden dich Freunde in BUILT. Teile sie oder lass deinen QR-Code im Profil scannen.</p>
      <button class="buddyid" data-act="onb-copy"><span class="mono">#${esc(ONB.buddy)}</span>${ICON.copy || ''}</button></div>
    <div class="onb-cta"><button class="btn ghost" data-act="onb-done" data-v="later">Später</button><button class="btn primary" data-act="onb-done" data-v="buddies">Ersten GymBuddy hinzufügen</button></div></div>`;
  // Nach der Anmeldung (bestehendes Konto): Chats entsperren, Altersbestätigung
  const boxes = (n, v, cur = true) => `<span class="otpboxes" aria-hidden="true" style="justify-content:center;gap:12px">${Array.from({ length: n }, (_, i) => `<span class="codebox${cur && i === v.length ? ' cur' : ''}">${v[i] ? '•' : ''}</span>`).join('')}</span>`;
  if (s === 'unlock') return `<div class="onb">${onbHead('', 0)}<div class="onb-body">
      <h1 class="display">Chats entsperren</h1><p class="muted" style="margin:-8px 0 0">Gib deinen Vault-Code ein.</p>
      <label class="otpwrap">${boxes(4, ONB.pin)}<input id="onb-in" class="otp" data-onb="vpin" value="" inputmode="numeric" autocomplete="off" maxlength="4" aria-label="4-stelliger Vault-Code" ${ONB.busy ? 'disabled' : ''}></label>${ONB.busy ? '<p class="small muted" style="margin:0">Entsperre …</p>' : onbErr()}
      <div class="onb-links"><button class="lnk" data-act="onb-go" data-v="rkey">Code vergessen?</button></div></div>
    <div class="onb-cta"><button class="btn ghost" data-act="onb-postnext">Später</button></div></div>`;
  if (s === 'rkey') return `<div class="onb">${onbHead('', 0)}<div class="onb-body">
      <h1 class="display">Chats entsperren</h1><p class="muted" style="margin:-8px 0 0">${vmeta() ? 'Mit deinem Wiederherstellungsschlüssel geht es auch ohne Code.' : 'Neu auf diesem Handy: Einmal brauchst du deinen Wiederherstellungsschlüssel.'}</p>
      <form id="rk-form" onsubmit="return false"><input type="text" name="username" autocomplete="username" value="${esc(LS.get('acct.email', '') || ONB.email)}" hidden>
      <label class="lbl"><input class="inp mono" id="onb-in" type="password" name="password" autocomplete="current-password" autocapitalize="characters" spellcheck="false" placeholder="Wiederherstellungsschlüssel" aria-label="Wiederherstellungsschlüssel"></label></form>${onbErr()}</div>
    <div class="onb-cta">${onbBtn('onb-rkey', 'Entsperren')}<button class="btn ghost" data-act="onb-postnext">Später</button></div></div>`;
  if (s === 'newpin') return `<div class="onb">${onbHead('', 0)}<div class="onb-body">
      <h1 class="display">Vault-Code wählen</h1><p class="muted" style="margin:-8px 0 0">${ONB.pin1 ? 'Zur Bestätigung noch einmal.' : 'Damit entsperrst du ab jetzt auf diesem Handy.'}</p>
      <label class="otpwrap">${boxes(4, ONB.pin)}<input id="onb-in" class="otp" data-onb="npin" value="" inputmode="numeric" autocomplete="off" maxlength="4" aria-label="Neuer 4-stelliger Vault-Code" ${ONB.busy ? 'disabled' : ''}></label>${ONB.busy ? '<p class="small muted" style="margin:0">Lade deinen Vault …</p>' : onbErr()}</div>
    <div class="onb-cta"></div></div>`;
  if (s === 'age') return `<div class="onb">${onbHead('', 0)}<div class="onb-body">
      <h1 class="display">Kurz bestätigen</h1><p class="muted" style="margin:-8px 0 0">Wir haben die Datenschutzerklärung ergänzt. BUILT ist ab 16 Jahren.</p>
      <label class="chk onb-chk"><input type="checkbox" data-onb="ok" ${ONB.ok ? 'checked' : ''}><span>Ich habe die <a href="#rechtliches:datenschutz">Datenschutzerklärung</a> und die <a href="#rechtliches:nutzung">Nutzungsbedingungen</a> gelesen und bin einverstanden.</span></label>
      <label class="chk onb-chk"><input type="checkbox" data-onb="age" ${ONB.age ? 'checked' : ''}><span>Ich bin mindestens 16 Jahre alt.</span></label>${onbErr()}</div>
    <div class="onb-cta">${onbBtn('onb-age', 'Weiter', !ONB.ok || !ONB.age)}</div></div>`;
  return '';
}
// Einladungscode (Testphase). Auch für angemeldete Konten ohne Zugang.
function viewInvite() {
  return `<div class="onb"><div class="onb-head"><button class="iconbtn" data-act="inv-other" aria-label="Andere E-Mail">${ICON.left}</button>${onbSegs(3, 7)}</div><div class="onb-body">
      <h1 class="display">Einladungscode</h1>
      <p class="muted" style="margin:-8px 0 0">BUILT ist gerade in der Testphase. Zum Mitmachen brauchst du einen Einladungscode.</p>
      <label class="lbl">Dein Code<input class="inp mono" id="onb-in" data-onb="invite" placeholder="BUILT-7K4Q" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12" style="letter-spacing:.12em;text-transform:uppercase${ONB.err ? ';border-color:var(--danger)' : ''}"></label>${onbErr()}
      <p class="small muted" style="margin:-4px 0 0">Jeder Code gilt einmal und 14 Tage lang. Wer dich einlädt, wird automatisch dein Buddy.</p></div>
    <div class="onb-cta"><p>Noch keinen Code? Schreib an ${esc(LEGAL.mail)}</p>${onbBtn('onb-invite', 'Weiter')}</div></div>`;
}
/* ---------- Zugang (Einladungscodes) ---------- */
let ACCESS = LS.get('access', null);
async function loadAccess() {
  const r = await sb.rpc('my_access');
  ACCESS = r.error ? { access: true, required: false, admin: false, old: true } : r.data;   // ohne Skript 12: alles wie bisher
  LS.set('access', ACCESS); return ACCESS;
}
const APP_LINK = 'https://shaolinbattlemonch.github.io/BUILT/';
const inviteText = x => `Hey, ich lade dich zu BUILT ein, unserer Trainings-App.

1. Öffne den Link in deinem Browser:
${APP_LINK}
2. Leg die Seite auf deinen Home-Bildschirm:
   Safari: Teilen, dann „Zum Home-Bildschirm“
   Chrome: Teilen oder Menü ⋮, dann „Zum Home-Bildschirm“ bzw. „Zum Startbildschirm hinzufügen“
   Firefox und Edge: Menü, dann „Zum Startbildschirm“
3. Öffne BUILT über das neue Symbol auf dem Home-Bildschirm, nicht im Browser.
4. Melde dich mit deiner E-Mail an.
5. Gib diesen Code ein: ${x.code}

Der Code gilt einmal und bis ${new Date(x.expires_at).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}.`;
let INV = { list: null, created: null, busy: false };
async function invLoad() { const r = await sb.rpc('list_invites'); INV.list = r.error ? [] : r.data || []; if (view === 'einladungen') render(); }
function viewInvites() {
  const req = !!(ACCESS && ACCESS.required), L = INV.list || [], now = Date.now();
  const open = L.filter(x => !x.used_by && !x.used_at && new Date(x.expires_at) > now), used = L.filter(x => x.used_at), gone = L.filter(x => !x.used_at && new Date(x.expires_at) <= now);
  const d = v => new Date(v).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const row = (x, meta, act = '') => `<div class="row" style="min-height:60px"><span style="display:flex;flex-direction:column;gap:2px;flex:1;min-width:0"><span class="mono" style="font-weight:700;letter-spacing:.08em">${esc(x.code)}</span><span class="small muted">${meta}</span></span>${act}</div>`;
  const c = INV.created && !L.some(y => y.code === INV.created.code && y.used_at) ? INV.created : null;
  return `<h1 class="display" style="font-size:30px">Einladungen</h1>
    <div class="rows glass"><label class="row tgl" style="cursor:pointer;min-height:64px"><span style="display:flex;flex-direction:column;gap:2px"><span>Einladung nötig</span><span class="small muted">${req ? 'Testphase: Neue Konten brauchen einen Code' : 'Aus: Jeder kann sich anmelden'}</span></span><input type="checkbox" role="switch" id="inv-req" ${req ? 'checked' : ''}><i aria-hidden="true"></i></label></div>
    <button class="btn primary" data-act="inv-create" ${INV.busy ? 'disabled' : ''}>${ICON.ticket}Code erstellen</button>
    ${c ? `<section class="card glass" style="align-items:center;gap:10px;padding:20px 16px"><span class="eyebrow">Neuer Code</span><span class="mono" style="font-size:30px;font-weight:700;letter-spacing:.1em">${esc(c.code)}</span><span class="small muted">Gilt einmal · bis ${d(c.expires_at)}</span>
      <div class="btnrow" style="width:100%"><button class="btn primary" data-act="inv-share" data-v="${esc(c.code)}">${ICON.share}Teilen</button><button class="btn ghost" data-act="inv-copy" data-v="${esc(c.code)}">${ICON.copy}Kopieren</button></div></section>` : ''}
    ${INV.list == null ? '<div class="empty">Lädt …</div>' : `
    <div class="secl">Offen · ${open.length}</div>
    ${open.length ? `<div class="rows glass">${open.map(x => row(x, `erstellt ${d(x.created_at)} · gilt bis ${d(x.expires_at)}`, `<button class="iconbtn" data-act="inv-share" data-v="${esc(x.code)}" aria-label="Code ${esc(x.code)} teilen">${ICON.share}</button><button class="iconbtn" data-act="inv-del" data-v="${esc(x.code)}" aria-label="Code ${esc(x.code)} löschen" style="color:var(--danger)">${ICON.trash}</button>`)).join('')}</div>` : '<span class="small muted" style="padding:0 4px">Keine offenen Codes.</span>'}
    ${used.length ? `<div class="secl">Benutzt · ${used.length}</div><div class="rows glass">${used.map(x => row(x, `${esc(x.used_name || 'Gelöschtes Konto')} · eingelöst am ${d(x.used_at)}`, x.used_by ? (PROFILES[x.used_by] ? avatar(x.used_by, 32) : `<span class="av" style="width:32px;height:32px;font-size:13px;background:#4a7280">${esc((x.used_name || '?')[0].toUpperCase())}</span>`) : '')).join('')}</div>` : ''}
    ${gone.length ? `<div class="secl">Abgelaufen · ${gone.length}</div><div class="rows glass" style="opacity:.6">${gone.map(x => row(x, `nicht eingelöst · abgelaufen am ${d(x.expires_at)}`)).join('')}</div>` : ''}`}
    <span class="small muted" style="padding:0 4px">Wer einen Code einlöst, wird automatisch dein Buddy. Konten, die nach 7 Tagen noch keinen Code eingelöst haben, werden automatisch gelöscht.</span>`;
}
async function invShare(code) {
  const x = (INV.created && INV.created.code === code ? INV.created : (INV.list || []).find(y => y.code === code)); if (!x) return;
  const text = inviteText(x);
  if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); toast('Einladung kopiert'); } catch (e) { toast('Kopieren hat nicht geklappt'); }
}
// Name: 2–24 Zeichen, Buchstaben (auch Umlaute) und Ziffern, höchstens ein Leerzeichen, nicht am Rand
const nameOk = v => { const t = String(v || ''); return t === t.trim() && /^[\p{L}\d]+( [\p{L}\d]+)?$/u.test(t) && [...t].length >= 2 && [...t].length <= 24; };
const avatarBig = () => `<span class="av onb-av" style="background:#7d7740">${esc((ONB.name.trim()[0] || '?').toUpperCase())}</span>`;
const sbMsg = e => { const m = String((e && (e.message || e.msg)) || ''); if (/Code passt nicht/.test(m)) return 'Der Code passt nicht. Prüfe ihn noch einmal.'; if (/Zu viele/.test(m)) return m; if (/expired|invalid/i.test(m)) return 'Der Code stimmt nicht oder ist abgelaufen.'; if (/rate|seconds/i.test(m)) return 'Bitte warte kurz, bevor du einen neuen Code anforderst.'; if (/valid_name|check constraint/i.test(m)) return 'Dieser Name ist nicht erlaubt. Bitte wähle einen anderen.'; if (/fetch|network/i.test(m)) return 'Keine Verbindung. Prüfe dein Internet.'; return m || 'Das hat nicht geklappt.'; };
async function onbAfterLogin() {
  const { data: u } = await sb.auth.getUser(); const id = u && u.user && u.user.id; if (!id) throw new Error('Anmeldung fehlgeschlagen');
  const p = (await sb.from('profiles').select('*').eq('id', id).maybeSingle()).data || {};
  ONB.uid = id; ONB.buddy = p.buddy_id || ''; if (!ONB.name) ONB.name = p.name || '';
  await loadAccess();
  if (!ACCESS.access) { ONB.inv = true; return onbGo('invite'); }
  return onbNext(p);
}
async function onbNext(p) {
  const id = ONB.uid;
  if (!p) p = (await sb.from('profiles').select('*').eq('id', id).maybeSingle()).data || {};
  const consent = (await sb.from('consents').select('kind').eq('kind', 'privacy').limit(1)).data;
  if (p.name && consent && consent.length) return onbKnown(id);   // bekanntes Konto: kein Onboarding
  onbGo('profile');
}
async function onbKnown(id) {
  const pkRes = ONB.pk; ONB.pk = null;
  if (!pkRes && pkOK()) LS.set('pk.offer', true);   // nach einer Anmeldung mit Code einmal den Passkey anbieten
  // Sitzung war ungültig und es ist dasselbe Konto: mit den Daten auf diesem Handy einfach weitermachen
  if (ONB.relogin && id === cfg.me) {
    ONB.relogin = false; LS.set('onb', {}); Object.assign(ONB, { step: 'welcome', code: '', err: '', busy: false });
    location.hash = '#start'; invalidate(); render(); await sync({ overlay: true }); return onbPost(pkRes);
  }
  ONB.relogin = false;
  return onbFinish(id, 'later', true, pkRes);
}
/* Nach der Anmeldung eines bestehenden Kontos: Chats entsperren und ggf. das Alter bestätigen.
   Mit Passkey (und Schloss) ist der Vault schon offen; fehlt auf dem Handy nur der Code, wird er einmal gewählt. */
async function onbPost(pkRes) {
  const q = [];
  try {
    if (pkRes && pkRes.raw) {
      if (vmeta()) { const k = await rawKeys(pkRes.raw); await unlocked({ dk: k.dk, raw: pkRes.raw, token: k.token, gk: k.gk }); chatAfterUnlock(); }
      else { ONB.raw = pkRes.raw; q.push('newpin'); }
    } else if (vmeta()) q.push('unlock');
    else if (await cloudHasVault()) q.push('rkey');
  } catch (e) { /* ohne Netz: später im Chat */ }
  if (!(await ageOk())) q.push('age');
  ONB.queue = q; onbPostNext();
}
function onbPostNext() {
  const n = (ONB.queue || []).shift();
  if (!n) { const was = ONB.post; Object.assign(ONB, { post: false, step: 'welcome', pin: '', pin1: '', raw: null, err: '', busy: false }); LS.set('onb', {}); if (was) { invalidate(); render(); } return; }
  ONB.post = true; onbGo(n);
}
async function onbVaultPin() {
  const pin = ONB.pin; ONB.busy = true; ONB.err = ''; render();
  const res = await openMeta(pin, vmeta());
  if (!res) { ONB.busy = false; ONB.pin = ''; ONB.err = 'Falscher Code. Bitte noch einmal.'; render(); setTimeout(() => { const i = $('#onb-in'); if (i) i.focus(); }, 60); return; }
  await unlocked(res); chatAfterUnlock(); onbPostNext();
}
async function onbNewPin() {
  const pin = ONB.pin;
  if (!ONB.pin1) { ONB.pin1 = pin; ONB.pin = ''; render(); setTimeout(() => { const i = $('#onb-in'); if (i) i.focus(); }, 60); return; }
  if (pin !== ONB.pin1) { ONB.pin1 = ''; ONB.pin = ''; ONB.err = 'Die Codes stimmen nicht überein. Bitte noch einmal.'; render(); setTimeout(() => { const i = $('#onb-in'); if (i) i.focus(); }, 60); return; }
  ONB.busy = true; render();
  const raw = ONB.raw, me = cfg.me;
  // Ein auf diesem Handy neu angelegter Vault passt nicht zum Schlüssel: dessen Einträge entfernen
  for (const r of await IDB.all(me)) await IDB.del(r.id);
  LS.set('vault.tomb.' + me, []); LS.set('vault.cloud.' + me, null);
  const k = await rawKeys(raw);
  LS.set('vault.' + me, await wrapMeta(pin, raw, true));
  await unlocked({ dk: k.dk, raw, token: k.token, gk: k.gk });
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* optional */ }
  chatAfterUnlock();
  vaultSync().then(() => gallerySync()).catch(() => {});
  onbPostNext();
}
async function cloudHasVault() {
  const r = await sb.from('vault').select('id').eq('user_id', cfg.me).not('id', 'like', 'k-pk.%').limit(1);
  return !r.error && !!(r.data && r.data.length);
}
async function chatAfterUnlock() { try { CK.state = 'none'; CK.for = null; if (await ensureChatKey()) { chatSync(); safeRender(); } } catch (e) { /* später im Chat */ } }
// Altersbestätigung (ab 3.9.5, Einwilligung „privacy“ Fassung 2). Ohne Netz nicht blockieren.
async function ageOk() {
  if (!cfg.me || LS.get('age.ok.' + cfg.me, false)) return true;
  const r = await sb.from('consents').select('id').eq('kind', 'privacy').eq('version', '2').limit(1);
  if (r.error) return true;
  if (r.data && r.data.length) { LS.set('age.ok.' + cfg.me, true); return true; }
  return false;
}
async function ageGate() { if (ageGate.done || !cfg.me || ONB.post || ONB.relogin) return; ageGate.done = true; try { if (!(await ageOk())) { ONB.ok = false; ONB.age = false; ONB.queue = ['age']; onbPostNext(); } } catch (e) { ageGate.done = false; } }
// Lokale Daten eines 2.2.1-Geräts auf die neue Profil-ID umziehen (Vault-Schlüssel, Galerie, Entwurf)
function onbMoveLocal(old, id) {
  ['vault.', 'vault.tok.', 'vault.cloud.', 'vault.tomb.', 'gal.key.', 'gal.tomb.', 'spot.tomb.', 'chat.hidden.', 'chat.msgs.', 'chat.read.'].forEach(k => {
    const v = localStorage.getItem('hb.' + k + old); if (v != null && localStorage.getItem('hb.' + k + id) == null) localStorage.setItem('hb.' + k + id, v);
  });
  // noch nicht gesendete eigene Einträge aus 2.2.1 behalten
  pending = pending.filter(p => p.person === old).map(p => ({ ...p, person: id }));
  events = []; seenIds = new Set(); lastSeq = 0; saveLog();
}
async function onbFinish(id, next, known, pkRes) {
  const old = LS.get('legacy.cfg', null);
  if (old && old.name) onbMoveLocal(old.name, id); else { events = []; seenIds = new Set(); lastSeq = 0; pending = []; saveLog(); }
  cfg = { me: id, url: SB_URL, key: 'supabase' }; LS.set('cfg', cfg); computePeople(); LS.set('onb', {}); Object.assign(ONB, { step: 'welcome', code: '', err: '' });
  location.hash = next === 'buddies' ? '#buddies' : '#start';
  invalidate(); render(); await sync({ overlay: true });
  if ((PROFILES[id] || {}).deleted_at) { location.hash = '#daten'; toast('Für dein Konto ist eine Löschung beantragt.'); return; }
  if (known) { await onbPost(pkRes); toast('Willkommen zurück'); }
  else LS.set('age.ok.' + id, true);
  // 3.10: Ziel und Erfahrung aus dem Onboarding als Ereignis speichern (erst jetzt gibt es cfg.me)
  const oa = LS.get('onb.aim', null);
  if (oa && AIM_KEYS.includes(oa.aim) && !aimInfo(id)) addEvent('aim', { aim: oa.aim, exp: EXP_KEYS.includes(oa.exp) ? oa.exp : '', back: !!oa.back }, `Ziel: ${AIM_NAME[oa.aim]}`);
  LS.set('onb.aim', null);
}

/* ---------- Ereignisse ---------- */
const readSetInputs = (i, j) => {
  const s = draft.items[i].sets[j], rIn = document.getElementById(`r-${i}-${j}`), wIn = document.getElementById(`w-${i}-${j}`);
  if (wIn && !wIn.readOnly) s.w = draft.items[i].ex.type === 'kg' ? wStore(wIn.value, draft.items[i].ex) : wIn.value; if (rIn && !rIn.readOnly) s.r = rIn.value;
  ['v', 'u'].forEach(k => { const el = document.getElementById(`${k}-${i}-${j}`); if (el) s[k] = el.value; }); return s;   // laufender Timer zeigt die Restzeit, nicht den Wert
};
// Körpergewichtsübungen: Seite (+/−) und Wert gehen an die Sätze darunter, die noch leer, nicht abgehakt und nicht selbst geändert sind
function propagateDown(i, j) {
  const it = draft.items[i], src = it.sets[j]; let changed = false;
  for (let k = j + 1; k < it.sets.length; k++) {
    const s = it.sets[k];
    if (s.done || int(s.r) || s.man) continue;
    if (s.w !== src.w || s.neg !== src.neg || s.alt !== src.alt) { s.w = src.w; s.neg = src.neg; s.alt = src.alt; s.mk = ''; s.lab = ''; changed = true; }
  }
  return changed;
}
/* 3.11.1: Tippfehler abfangen, bevor sie Verlauf, Rekorde und Crew-Vergleich verderben. Unmögliches wird nicht angenommen.
   Mehr als 20 % über der Spanne bzw. über dem schwersten Gewicht bisher fragt einmal nach (Manu 25.12.2026), sperrt aber nicht:
   ein echter Sprung bleibt möglich. Beim Gewicht zusätzlich mehr als 2 Stufen, sonst fragt BUILT bei leichten Hanteln (6 → 8 kg) ständig. */
const ODD_PCT = 1.2;
function oddSet(it, s) {
  const x = it.ex, r = int(s.r), w = num(s.w), sec = x.type === 'time' || x.kt, ca = x.type === 'ca', reps = !sec && !ca && x.type !== 'tr';
  if (reps && String(s.r).trim() !== '' && !(r > 0)) return { no: 'Trag die Wiederholungen als Zahl ein.', f: 'r' };
  if (ca ? r > 600 : sec ? r > 3600 : r > 200) return { no: ca ? 'Höchstens 600 Minuten.' : sec ? 'Höchstens 3.600 Sekunden.' : 'Höchstens 200 Wiederholungen pro Satz.', f: 'r' };
  if (x.type === 'kg' || x.type === 'bw') {
    const u = unitOf(x), bw = x.type === 'bw', top = bw ? 300 : 1000, v = bw && s.neg ? -Math.abs(w) : w;
    if (v < 0 && !bw) return { no: 'Das Gewicht kann nicht negativ sein.', f: 'w' };
    if (Math.abs(v) > top) return { no: `Höchstens ${fmtU(top, u)}. Bitte prüfe das Gewicht.`, f: 'w' };
    const K = knownWeights(cfg.me, x), best = K.length ? Math.max(...K) : null;
    const lim = best == null ? (bw ? 40 : 300) : bw ? Math.max(0, best) + 10 : Math.max(best * ODD_PCT, best + 2 * stepOf(x));
    if (v > lim + 1e-9 && !it.sets.some(z => num(z.okw) >= v - 1e-9)) return { ask: v, best, f: 'w' };
  }
  // Wiederholungen, Sekunden, Minuten: Spanne +20 %, außer du hast bei dieser Übung schon so viel geschafft
  if (r > Math.ceil(x.max * ODD_PCT) && x.type !== 'tr' && !it.sets.some(z => int(z.okr) >= r)) {
    const was = Math.max(0, ...normalSessions(cfg.me, x.id, etype(x), xk(x)).flatMap(h => h.sets.map(z => int(z.r))));
    if (r > was) return { ask: r, f: 'r', unit: ca ? 'Minuten' : sec ? 'Sekunden' : 'Wiederholungen' };
  }
  return null;
}
let ODD = null;
// true = angehalten (Hinweis oder Rückfrage), go = danach weitermachen
function oddStop(i, j, go) {
  const it = draft.items[i], x = it.ex, o = oddSet(it, it.sets[j]); if (!o) return false;
  const u = unitOf(x), pl = isPlated(x), side = kg => `2x ${wDisp(kg, x)} ${u}`;
  ODD = { i, j, f: o.f, v: o.ask, go };
  if (o.no) { toast(o.no); oddFocus(); return true; }
  const show = kg => (pl ? side(kg) : fmtU(kg, u)), b = pl ? baseW(x) : 0;
  const txt = o.f === 'r' ? `Deine Spanne ist ${x.min}–${x.max}.${o.unit === 'Wiederholungen' && x.type === 'kg' ? ' Wenn es stimmt, ist das Gewicht zu leicht.' : ''}`
    : (pl ? `Zusammen ${b ? `mit ${fmtU(b, u)} ${usesEmpty(x) ? 'Leergewicht' : 'Stange'} ` : ''}${fmtU(o.ask, u)}. ` : '') + (o.best == null ? 'Das ist viel für den ersten Eintrag.' : o.best > 0 ? `Dein schwerstes Gewicht war bisher ${show(o.best)}.` : 'Bisher hast du ohne Zusatzgewicht trainiert.');
  sheet(`<span class="eyebrow">${esc(x.name)} · Satz ${j + 1}</span><h2>Stimmen ${o.f === 'r' ? `${o.ask} ${o.unit}` : show(o.ask)}?</h2>
    <p class="muted" style="margin:-6px 0 0">${txt}</p>
    <div class="btnrow"><button class="btn primary" data-act="odd-fix">Ändern</button><button class="btn ghost" data-act="odd-ok">Ja, stimmt</button></div>`);
  const bd = $('#modal .backdrop'); if (bd) bd.classList.add('odd');
  oddMark();
  return true;
}
// Betroffenes Feld in Tagesfarbe, blinkt zweimal und bleibt markiert, bis du es änderst
function oddMark() {
  document.querySelectorAll('.oddf').forEach(e => e.classList.remove('oddf', 'fillme', 'blink'));
  const el = ODD && document.getElementById(`${ODD.f}-${ODD.i}-${ODD.j}`), fld = el && (el.closest('.field') || el); if (!fld) return null;
  const a = $('#app'); a.scrollTop += fld.getBoundingClientRect().top - innerHeight * 0.3;
  fld.classList.add('oddf', 'fillme'); void fld.offsetWidth; fld.classList.add('blink');
  return el;
}
function oddFocus() {
  const el = oddMark(); if (!el || el.disabled || el.readOnly) return;
  el.focus({ preventScroll: true }); if (el.select) el.select();
  el.addEventListener('input', () => { const f = el.closest('.oddf'); if (f) f.classList.remove('oddf', 'fillme', 'blink'); }, { once: true });
}
// Alle Sätze mit Werten prüfen (Abschluss und Training bearbeiten)
function oddAny(go) {
  for (let i = 0; i < draft.items.length; i++) for (let j = 0; j < draft.items[i].sets.length; j++) { const s = draft.items[i].sets[j]; if ((s.done || int(s.r) > 0) && oddStop(i, j, go)) return true; }
  return false;
}
const actions = {
  'odd-fix': () => { closeModal(); oddFocus(); },
  'odd-ok': () => { const o = ODD; if (!o || !draft) return; draft.items[o.i].sets[o.j][o.f === 'r' ? 'okr' : 'okw'] = o.v; ODD = null; closeModal(); saveDraft(); o.go(); },
  'to-flames': () => { const el = $('#flammen'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  'fl-toggle': t => { const p = t.dataset.p; if (FLAME_OPEN.has(p)) FLAME_OPEN.delete(p); else FLAME_OPEN.add(p); render(); },
  'feed-rec': (t, e) => { e.preventDefault(); e.stopPropagation(); const id = t.dataset.id; if (FEED_OPEN.has(id)) FEED_OPEN.delete(id); else FEED_OPEN.add(id); render(); },
  'cm-react': t => { chatReact(t.dataset.id, t.dataset.v); closeModal(); },
  'cm-emoji': t => openChatMenu(t.dataset.id, true),
  'cm-reply': t => { CHAT.reply = { p: CHAT.open, id: t.dataset.id }; closeModal(); refreshReplyBar(); const i = $('#chat-in'); if (i) i.focus(); },
  'cm-reply-x': () => { CHAT.reply = null; refreshReplyBar(); },
  'cm-copy': t => { const m = CHAT.msgs.find(x => x.id === t.dataset.id); closeModal(); if (m && navigator.clipboard) navigator.clipboard.writeText(m.text).then(() => toast('Kopiert'), () => toast('Kopieren nicht möglich')); },
  'cm-del2': t => { closeModal(); chatDelete(t.dataset.id); },
  'cm-report': t => { const m = CHAT.msgs.find(x => x.id === t.dataset.id); if (!m) return; sheet(`<h2>Nachricht melden</h2><div class="cm-msg" style="align-self:stretch;max-width:none"><b class="small" style="color:${nameColor(m.from)}">${nm(m.from)}</b><br>${esc(m.text)}</div>
    <span class="eyebrow">Warum?</span><div class="pick col" role="radiogroup">${['Beleidigung oder Belästigung', 'Spam oder Betrug', 'Unangemessene Inhalte', 'Etwas anderes'].map((r, i) => `<label class="chk"><input type="radio" name="rep-why" value="${esc(r)}" ${i === 0 ? 'checked' : ''}><span>${esc(r)}</span></label>`).join('')}</div>
    <label class="chk"><input type="checkbox" id="rep-block"><span>${nm(m.from)} zusätzlich blockieren</span></label>
    <span class="small muted">Die Nachricht wird zur Prüfung entschlüsselt mitgeschickt und für dich ausgeblendet. ${nm(m.from)} erfährt nicht, wer gemeldet hat.</span>
    <div class="btnrow col"><button class="btn danger" data-act="cm-report-yes" data-id="${esc(m.id)}">Melden</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`); },
  'cm-report-yes': async t => { const m = CHAT.msgs.find(x => x.id === t.dataset.id); const why = (document.querySelector('input[name="rep-why"]:checked') || {}).value || '', block = $('#rep-block') && $('#rep-block').checked;
    const h = chatHidden(); if (!h.includes(t.dataset.id)) h.push(t.dataset.id); LS.set('chat.hidden.' + cfg.me, h); closeModal(); chatChanged();
    const r = m ? await sb.from('reports').insert({ target_type: 'message', target_id: m.id, reason: why.slice(0, 500), content: m.text.slice(0, 4000) }) : { error: true };
    toast(r.error ? 'Ausgeblendet. Melden klappt beim nächsten Mal.' : 'Gemeldet und ausgeblendet');
    if (block && m) { await rpcDo('block_user', { other: m.from }); location.hash = '#chats'; } },
  'cm-jump': (t, e) => { e.stopPropagation(); const el = document.getElementById('cm-' + t.dataset.id); if (!el) { toast('Nachricht nicht mehr da'); return; } el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.remove('flash'); el.getBoundingClientRect(); el.classList.add('flash'); },
  start: () => startTraining(false),
  'ca-open': () => caSheet(),
  'ca-start': t => startCardio(t.dataset.id),
  'start-normal': () => startTraining(true),
  'other-day': () => { otherDayAsk = true; render(); },
  'pause-open': () => pauseOpen(),
  'step-adopt': t => { const el = $('#f-step'); if (el) { el.value = fmtIn(+t.dataset.v); el.dispatchEvent(new Event('input', { bubbles: true })); } t.closest('.help').remove(); },
  'kurz-open': () => { const k = (PROFILES[cfg.me] || {}).kurz || '';
    sheet(`<h2>Kürzel im Kalender</h2><p class="muted" style="margin:0">Steht in den Marken im Kalender, damit deine Crew dich erkennt. 1–2 Buchstaben oder Ziffern. Leer lassen: Die App wählt automatisch.</p>
      <input class="inp mono" id="kurz-in" maxlength="2" value="${esc(k)}" placeholder="${esc(kurzMap()[cfg.me] || '')}" autocapitalize="characters" autocomplete="off" spellcheck="false" style="font-size:22px;text-align:center;letter-spacing:.1em">
      <div class="err" id="kurz-err" hidden></div>
      <div class="btnrow col"><button class="btn primary" data-act="kurz-save">Speichern</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`); },
  'kurz-save': async () => { const v = ($('#kurz-in').value || '').trim(), e = $('#kurz-err');
    if (v && !/^[A-Za-zÄÖÜäöüß0-9]{1,2}$/.test(v)) { e.textContent = 'Nur Buchstaben oder Ziffern, höchstens 2.'; e.hidden = false; return; }
    const r = await sb.from('profiles').update({ kurz: v || null }).eq('id', cfg.me);
    if (r.error) { e.textContent = 'Speichern hat nicht geklappt.'; e.hidden = false; return; }
    if (PROFILES[cfg.me]) PROFILES[cfg.me].kurz = v || null; LS.set('profiles', PROFILES); closeModal(); toast('Kürzel gespeichert'); render(); },
  'pz-reason': t => { PZS.reason = PZS.reason === t.dataset.v ? '' : t.dataset.v; pauseSheet(); },
  'pz-noreason': () => { PZS.reason = ''; pauseSheet(); },
  'pz-consent': () => healthSheet(() => pauseSheet(), 'pause'),
  'pz-reopen': () => pauseSheet(),
  'pz-quick': t => pzQuick(t.dataset.v),
  'pz-day': t => pzDay(t.dataset.v),
  'pz-month': t => { const [y, m] = PZS.m.split('-').map(Number), d = new Date(y, m - 1 + (+t.dataset.v), 1); PZS.m = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`; pauseSheet(); },
  'pz-save': () => pzSave(),
  'pz-end': () => pzEnd(),
  'pz-privacy': () => { PZS.reopen = true; $('#modal').innerHTML = ''; location.hash = '#privatsphaere'; },
  'other-no': () => { otherDayAsk = false; render(); },
  'start-day': t => { otherDayAsk = false; startTraining(false, t.dataset.v); },
  sync: () => sync({ overlay: true }),
  tmr: t => { const i = +t.dataset.i, j = +t.dataset.j; if (TIMER && TIMER.i === i && TIMER.j === j) tmrPause(); else tmrStart(i, j); },
  'tmr-pause': () => tmrPause(),
  'tmr-stop': () => tmrStop(),
  'tmr-x': () => tmrEnd(null),
  'why-rm': t => { const it = draft.items[+t.dataset.i], k = it.rm.length - 1; if (k < 0) return; it.rm[k] = it.rm[k] === t.dataset.v ? '' : t.dataset.v; saveDraft(); rerenderCard(+t.dataset.i); },
  'why-add': t => { const it = draft.items[+t.dataset.i], l = [...it.sets].reverse().find(x => x.add); if (!l) return; l.a = l.a === t.dataset.v ? '' : t.dataset.v; saveDraft(); rerenderCard(+t.dataset.i); },
  check: t => {
    const i = +t.dataset.i, j = +t.dataset.j, x = draft.items[i].ex, r = restOf();
    const ssA = draft.edit ? -1 : ssPair(i), S0 = draft.items[i].sets[j];
    if (RATE && rateIs().includes(i) && RATE.j === j) {   // Akku: Bewertung abbrechen
      if (RATE.ss) { const k = RATE.is.length > 1 && RATE.last != null ? RATE.last : i; draft.items[k].sets[j].done = false; restClear(false); }
      RATE = null; saveDraft(); rerenderCard(i); return;
    }
    if (ssA >= 0 && S0.done && !S0.f) { S0.done = false; saveDraft(); rerenderCard(i); return; }   // nur abgehakt, Partner fehlt noch: Haken wieder raus
    if (r && r.i === i && r.j === j && !draft.items[i].sets[j].done) { restClear(); return; }
    if (TIMER && TIMER.i === i && TIMER.j === j) { tmrStop(); if (x.type === 'time' || x.kt) return; }   // 3.9.9.3: Stopp per Haken = Limit
    const s = readSetInputs(i, j);
    if (!s.done && x.type === 'tr') {
      if (!int(s.w)) s.w = String(draft.items[i].tt || x.min);
      if (!int(s.r)) { toast('Trag zuerst die Wiederholungen ein.'); const r = document.getElementById(`r-${i}-${j}`); if (r) r.focus(); return; }
    }
    if (!s.done && oddStop(i, j, () => { const b = document.querySelector(`[data-row="${i}-${j}"] .check`); if (b) actions.check(b); })) return;
    if (!s.done && x.type === 'kg' && !num(s.w)) { toast('Trag zuerst das Gewicht ein.'); const w = document.getElementById(`w-${i}-${j}`); if (w) w.focus(); return; }
    if (!s.done && !int(s.r) && (x.type === 'time' || x.kt || x.type === 'ca')) s.r = String(draft.items[i].tt || x.min);
    if (!s.done && !int(s.r)) { const mine = lastAny(cfg.me, x.id, xk(x)); s.r = String(draft.deload ? x.min : s.t || (mine && mine.type === x.type && mine.sets[j] ? mine.sets[j].r : x.max)); }
    // 3.9.9.3: auch reine Zeitübungen werden bewertet (Sekunden, die noch drin gewesen wären)
    if (ssA >= 0 && !s.done) { ssTick(i, j); return; }
    rateOpen(i, j);
  },
  rate: t => {
    const i = +t.dataset.i, j = +t.dataset.j, s = draft.items[i].sets[j], first = !s.done, r = restOf();
    s.done = true; s.f = t.dataset.v;
    if (RATE && RATE.ss) {
      RATE.is = RATE.is.filter(k => k !== i); RATE.last = null; if (!RATE.is.length) RATE = null;
      if (r && r.fj === j && cardOf(r.fi) === cardOf(i)) r.total = restTotal(i, j);
      saveDraft(); rerenderCard(i); restTick(); return;
    }
    RATE = null; saveDraft();
    if (!draft.edit && (first || (r && cardOf(r.fi) === cardOf(i) && r.fj === j))) {
      if (first) restStart(i, j); else { r.total = restTotal(i, j); saveDraft(); }
    }
    rerenderCard(i); restTick();
  },
  sign: t => {
    const i = +t.dataset.i, j = +t.dataset.j, it = draft.items[i];
    it.sets.forEach((x, k) => readSetInputs(i, k));
    const s = it.sets[j]; if (s.done) return;
    [s.w, s.alt] = [s.alt, s.w]; s.neg = !s.neg; s.man = true; s.mk = ''; s.lab = '';
    propagateDown(i, j);
    saveDraft(); rerenderCard(i);
  },
  'wu-done': () => { const w = draft.wu; const v = ($('#wu-min') || {}).value; if (v != null) w.min = String(v).slice(0, 6); wuInc(); w.done = !w.done; if (w.done && !w.min) w.min = '6:00'; saveDraft(); render(); },
  'wu-dev': () => sheet(`<h2>Aufwärm-Gerät</h2><p class="muted" style="margin:-6px 0 0">Gilt für diesen Trainingstag, nur für dich.</p><div class="rows glass">${Object.entries(WU_DEV).map(([k, v]) => `<button class="row" data-act="wu-devpick" data-v="${k}">${v}<span class="v">${k === draft.wu.dev ? ICON.check : ''}</span></button>`).join('')}</div><button class="btn ghost" data-act="mclose">Abbrechen</button>`),
  'wu-devpick': t => { const k = t.dataset.v; if (!WU_DEV[k]) return; draft.wu.dev = k; const m = LS.get('wu.dev', {}); m[draft.day] = k; LS.set('wu.dev', m); closeModal(); saveDraft(); render(); },
  'wu-skip': () => sheet(`<span class="eyebrow">Aufwärmen</span><h2>Aufwärmen überspringen?</h2><p class="muted" style="margin:-6px 0 0">5–8 Minuten locker machen Muskeln und Gelenke warm. Du bist in den ersten Sätzen kräftiger und beweglicher, und das Risiko für Zerrungen sinkt.</p><div class="btnrow"><button class="btn ghost" data-act="wu-skipok">Überspringen</button><button class="btn primary" data-act="mclose">Aufwärmen</button></div>`),
  'wu-skipok': () => { draft.wu.skip = true; closeModal(); saveDraft(); render(); },
  wu: t => { const it = draft.items[+t.dataset.i]; it.wu[0] = !it.wu[0]; saveDraft(); rerenderCard(+t.dataset.i); },
  'plateau-down': t => {
    const i = +t.dataset.i, it = draft.items[i], x = it.ex, step = stepOf(x); let less = '';
    it.sets.forEach((s, j) => readSetInputs(i, j));
    it.sets.forEach(s => {
      if (s.done) return;
      const cur = Math.abs(num(s.w)) * (s.neg ? -1 : 1);
      if (x.type === 'kg') { if (!cur) return; const w = lighter(x, cur); if (w >= cur) return; less = less || lightTxt(x, cur); s.w = fmtIn(w); s.mk = 'down'; s.lab = lightLab(x, cur, w); }
      else if (x.type === 'bw') { const w = roundTo(cur - step, step), d = w - cur; if (w < 0 !== s.neg) { s.alt = s.w; s.neg = w < 0; } s.w = w ? fmtIn(w) : ''; s.mk = 'down'; s.lab = '↓ ' + kgLabel(d); }
    });
    if (x.type === 'kg' && !less) { toast('Leichter geht es hier nicht. Tausche gegen eine leichtere Übung.'); return; }
    it.kind = 'hold'; it.hint = x.type === 'kg' ? `Seit 3 Trainings kein Fortschritt. Heute ${less}.` : `Seit 3 Trainings kein Fortschritt. Heute ${fmtN(step)} kg leichter.`;
    saveDraft(); rerenderCard(i); toast('Gewicht für heute reduziert');
  },
  // + Satz holt zuerst einen gestrichenen Satz zurück, sonst ist es ein zusätzlicher Satz (Grund optional)
  addset: t => {
    const i = +t.dataset.i, it = draft.items[i]; it.sets.forEach((s, j) => readSetInputs(i, j)); const l = it.sets[it.sets.length - 1];
    const back = it.rm.length > 0; if (back) it.rm.pop();
    it.sets.push(blankSet(null, { w: l ? (it.ex.type === 'tr' ? String(it.tt || l.w) : l.w) : '', neg: l ? l.neg : false, alt: l ? l.alt : '', mk: l && !l.add ? l.mk : '', lab: l && !l.add ? l.lab : '', add: !back }));
    saveDraft(); rerenderCard(i);
  },
  // − Satz: ein zusätzlicher Satz verschwindet einfach, ein geplanter wird gestrichen (Grund optional)
  delset: t => {
    // 3.9.8: streicht den untersten noch nicht abgehakten Satz, auch den letzten (dann „Alle Sätze ausgelassen“)
    const i = +t.dataset.i, it = draft.items[i]; it.sets.forEach((s, j) => readSetInputs(i, j));
    let j = it.sets.length - 1; while (j >= 0 && it.sets[j].done) j--;
    if (j < 0) { toast('Abgehakte Sätze bleiben stehen.'); return; }
    if (TIMER && TIMER.i === i) { if (TIMER.j === j) tmrEnd(null); else if (TIMER.j > j) TIMER.j--; }
    if (RATE && rateIs().includes(i)) RATE = null;
    const l = it.sets.splice(j, 1)[0]; if (!l.add) it.rm.push('');
    saveDraft(); rerenderCard(i);
  },
  'tr-add': () => trainExForm('add'),
  fix393: t => { applyPlan393(); const a = LS.get('notice.ack', {}); a[t.dataset.id] = 1; LS.set('notice.ack', a); toast('Plan angepasst'); render(); },
  fsw: t => { const w = t.closest('.fsw'), inp = w.querySelector('input'); if (inp.value === t.dataset.v) return; inp.value = t.dataset.v; w.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === t))); if (w.dataset.name === 'when' && $('#tf-rest')) { pkKeep(); trainFormRest(libGet(PK.sel), false); } if ($('#f-warm-l small') && w.dataset.name === 'who') { const sm = $('#f-warm-l small'); sm.textContent = 'Ein Satz mit 60 % × 6 vor den Arbeitssätzen.' + (inp.value === 'crew' ? ' Wird mit deiner Crew abgeglichen.' : ''); } },
  excfg: t => { const it = draft && draft.items[+t.dataset.i]; if (!it) return; it.cfg = !it.cfg; if (it.cfg && !GEAR_SEEN.has(it.ex.id)) { GEAR_SEEN.add(it.ex.id); LS.set('gear.seen', [...GEAR_SEEN]); } saveDraft(); rerenderCard(+t.dataset.i); },
  'ex-gear': t => setExGear(+t.dataset.i, t.dataset.v, !!t.dataset.close),
  'gear-help': t => gearHelpSheet(+t.dataset.i),
  'gear-fix': t => { const i = +t.dataset.i, it = draft.items[i], g = t.dataset.v; addEvent('gear_fix', { exId: it.ex.id, from: xg(it.ex), to: g, ...grKey(it.ex) }, `${exName(it.ex)}: ${gearLabel(xg(it.ex))} → ${gearLabel(g)}, Verlauf korrigiert`); closeModal(); applyExGear(i, g); toast('Gerät korrigiert, dein Verlauf bleibt'); },
  'gear-today': t => { const i = +t.dataset.i; closeModal(); applyExGear(i, t.dataset.v); toast('Nur heute an diesem Gerät'); },
  'var-next': t => { const i = +t.dataset.i; swapForm(i); const L = libGet(t.dataset.id); if (L && PK && PK.onSel) { PK.sel = L.id; PK.pre = { when: 'plan', who: 'me' }; renderPick(); PK.onSel(L); const b = $('#tf-rest'); if (b) b.scrollIntoView({ block: 'start' }); } },
  'swap-open': t => (draft && draft.edit ? edPickForm(+t.dataset.i) : swapForm(+t.dataset.i)),
  'mf-side': t => { const f = $('#mf-flip'); if (!f) return; f.classList.toggle('turned', t.dataset.v === 'b'); document.querySelectorAll('[data-act="mf-side"]').forEach(b => b.setAttribute('aria-pressed', String(b === t))); },
  'mus-edit': () => openMusEditor(),
  'me-side': t => { musEd.view = t.dataset.v; musEdRender(); },
  'me-cancel': () => { const o = $('#museditor'); if (o) o.remove(); musEd = null; },
  'me-done': () => { $('#f-muscles').value = JSON.stringify(musEd.m); $('#f-mus-prev').innerHTML = musPreview(musEd.m, musEd.tk); const o = $('#museditor'); if (o) o.remove(); musEd = null; },
  'swap-follow': t => {
    const sw = st().swaps.find(e => e.id === t.dataset.id), i = +t.dataset.i; if (!sw) return;
    doSwap(i, clone(sw.data.to), { id: sw.data.fromId, name: sw.data.fromName }, sw.person, false); render(); toast('Getauscht');
  },
  'swap-ignore': t => { draft.swapIgnored.push(t.dataset.id); saveDraft(); render(); },
  'finish-ask': () => { if (!oddAny(() => finishSheet())) finishSheet(); },
  'finish-yes': () => { FILL = null; finishTraining(); },
  'fill-start': () => { closeModal(); FILL = { total: fillOpen() }; const tb = $('.trainbar'); if (tb) tb.outerHTML = trainBar(); fillMark(true); },
  'fill-go': () => { if (FILL) { FILL.key = null; fillMark(true); } },
  'fill-end': () => { FILL = null; document.querySelectorAll('.fillme').forEach(e => e.classList.remove('fillme', 'blink')); const tb = $('.trainbar'); if (tb) tb.outerHTML = trainBar(); finishSheet(); },   // X → zurück zur Auswahl Werte eintragen / Jetzt beenden
  'discard-ask': () => discardSheet(),
  'discard-yes': () => { TIMER = null; clearTimeout(tmrTO); RATE = null; clearTimeout(restTO); draft = null; saveDraft(); $('#modal').innerHTML = ''; toast('Training verworfen'); location.hash = '#start'; },
  'bw-save': () => {
    if (!hasConsent('health')) { healthSheet(() => actions['bw-save'](), 'bw'); return; }
    const el = $('#bw-in'), v = num(el && el.value), fe = $('#bw-from');
    let from = fe && /^\d{4}-\d{2}-\d{2}$/.test(fe.value) ? fe.value : todayStr();
    if (from > todayStr()) from = todayStr();
    if (v < 30 || v > 300) { toast('Bitte ein Gewicht zwischen 30 und 300 kg eingeben.'); return; }
    const kg = Math.round(v * 10) / 10;
    addEvent('bodyweight', { kg, from }, `Körpergewicht ${fmtN(kg)} kg ab ${new Date(from + 'T12:00').toLocaleDateString('de-DE')}`);
    toast(from === todayStr() ? 'Körpergewicht gespeichert' : 'Körpergewicht für diesen Zeitraum gespeichert'); render();
  },
  vtab: t => { verlaufTab = t.dataset.v; render(); },
  exmode: t => { exMode = t.dataset.v; render(); },
  'vl-sel': t => { const p = t.dataset.p; if (vlSel.has(p)) vlSel.delete(p); else vlSel.add(p); render(); },
  'st-sel': t => { const p = t.dataset.p; if (stSel.has(p)) stSel.delete(p); else stSel.add(p); render(); },
  'st-day': t => { stDay = t.dataset.v; render(); },
  'vl-friends': t => vlFriendsSheet(t.dataset.id),
  exper: t => { exPeriod = t.dataset.v; render(); },
  calmove: t => { cal.m += +t.dataset.v; if (cal.m < 0) { cal.m = 11; cal.y--; } if (cal.m > 11) { cal.m = 0; cal.y++; } render(); },
  calday: t => { cal.sel = t.dataset.v; render(); },
  nfilter: t => { notesFilter = t.dataset.v; render(); },
  accept: t => acceptChange(t.dataset.id, false),
  'accept-draft': t => acceptChange(t.dataset.id, true),
  dismiss: t => dismissChange(t.dataset.id),
  'vor-toggle': t => { const k = t.dataset.k; VOR_OPEN.has(k) ? VOR_OPEN.delete(k) : VOR_OPEN.add(k); render(); },
  'vor-ok': t => { acceptChange(t.dataset.id, t.dataset.d === '1'); render(); },
  'notice-ok': t => { const id = t.dataset.id; if (id === 'regen') LS.set('regen.ack', Date.now()); else { const a = LS.get('notice.ack', {}); a[id] = 1; LS.set('notice.ack', a); } render(); },
  bday: t => { builder.day = t.dataset.v; render(); },
  bmove: t => {   // 3.12: ein Supersatz wandert als ein Eintrag
    const a = builder.work[builder.day].exercises, i = +t.dataset.i, v = +t.dataset.v, B = []; a.forEach((x, k) => { if (x.ss && k && a[k - 1].ss === x.ss) B[B.length - 1].push(x); else B.push([x]); });
    const n = B.findIndex(q => q.includes(a[i])), m = n + v; if (m < 0 || m >= B.length) return; [B[n], B[m]] = [B[m], B[n]]; a.splice(0, a.length, ...B.flat()); markDirty(); render();
  },
  bsplit: t => { const a = builder.work[builder.day].exercises, id = a[+t.dataset.i].ss; a.forEach(x => { if (x.ss === id) delete x.ss; }); markDirty(); render(); toast('Getrennt. Speichern nicht vergessen.'); },
  'ss-pick': () => { const A = ssFromForm(); if (A) { SSF = { tab: 0, ex: [A, null], rounds: int($('#f-sets').value), warm: $('#f-warmup').checked, refs: [A.old] }; ssPickForm(1); } },
  'ss-tab': t => { ssKeep(); SSF.tab = +t.dataset.v; ssForm(); },
  'ss-ex': () => { ssKeep(); ssPickForm(SSF.tab); },
  'ss-ab': () => { ssKeep(); SSF.ex.reverse(); SSF.tab = 1 - SSF.tab; ssForm(); },
  'ss-split': () => { const a = builder.work[builder.day].exercises, x = SSF.refs[0]; SSF = null; PK = null; $('#modal').innerHTML = ''; if (x.ss) { const id = x.ss; a.forEach(y => { if (y.ss === id) delete y.ss; }); markDirty(); toast('Getrennt. Speichern nicht vergessen.'); } render(); },
  'ss-use': () => ssTake(true),
  'ss-other': () => { ddsClose(); PK.sel = ''; renderPick(); },
  bedit: t => { const a = builder.work[builder.day].exercises, i = +t.dataset.i, x = a[i], y = a[i + 1]; if (x.ss && y && y.ss === x.ss) { SSF = { tab: 0, ex: [ssOf(x), ssOf(y)], rounds: +x.sets, warm: !!(x.warmup || y.warmup), refs: [x, y] }; ssForm(); } else exerciseForm('edit', i); },
  breplace: t => exerciseForm('replace', +t.dataset.i),
  badd: () => exerciseForm('add'),
  bremove: t => { const a = builder.work[builder.day].exercises, i = +t.dataset.i, two = a[i].ss && a[i + 1] && a[i + 1].ss === a[i].ss, x = a.splice(i, two ? 2 : 1)[0]; markDirty(); render(); toast(`${two ? 'Supersatz' : x.name} entfernt. Speichern nicht vergessen.`); },
  bdiscard: () => { const b = builder, saved = planOf(cfg.me, b.kind); Object.keys(b.dirty).filter(d => b.dirty[d]).forEach(d => { if (saved[d]) b.work[d] = clone(saved[d]); else delete b.work[d]; b.dirty[d] = false; }); if (!b.work[b.day]) b.day = PD(b.work)[0]; render(); },
  pkind: t => { if (builderDirty() && builder.kind !== t.dataset.v) { toast('Speichere oder verwirf zuerst deine Änderungen.'); return; } planKind = t.dataset.v; render(); },
  'bday-add': () => addPlanDay(),
  'bday-edit': () => { DAYART = ''; dayEditSheet(false); },
  'dn-art': t => dayArt(t.dataset.v),
  'dn-dev': t => dayDev(t.dataset.v),
  'bday-del': () => dayEditSheet(false, true),
  'bday-del-no': () => dayEditSheet(false),
  'bday-del-yes': () => deletePlanDay(),
  'bday-cancel': () => { const d = builder.day; if (!planOf(cfg.me, builder.kind)[d]) { delete builder.work[d]; delete builder.dirty[d]; builder.day = PD(builder.work)[0]; } closeModal(); render(); },
  nscope: t => { const it = draft && draft.items[+t.dataset.i]; if (!it) return; it.nscope = t.dataset.v; saveDraft(); render(); setTimeout(() => { const ta = document.getElementById('note-' + t.dataset.i); if (ta) ta.focus(); }, 30); },
  skind: t => { startKind = t.dataset.v; otherDayAsk = false; render(); },
  'bud-send': async t => { const id = t.dataset.id; if (budState(id) === 'incoming') { await rpcDo('respond_friend_request', { other: id, accept: true }, 'Ihr seid jetzt Gym Buddys'); return; } const r = await rpcDo('send_friend_request', { target: id }); if (r) toast(r === 'accepted' ? 'Ihr seid jetzt Gym Buddys' : 'Anfrage gesendet'); },
  'bud-accept': t => rpcDo('respond_friend_request', { other: t.dataset.id, accept: true }, 'Ihr seid jetzt Gym Buddys'),
  'bud-decline': t => rpcDo('respond_friend_request', { other: t.dataset.id, accept: false }, 'Anfrage abgelehnt'),
  'bud-cancel': async t => { const me = cfg.me, o = t.dataset.id; const r = await sb.from('friendships').delete().eq('a', me < o ? me : o).eq('b', me < o ? o : me); toast(r.error ? 'Das hat nicht geklappt.' : 'Anfrage zurückgezogen'); await sync({ quiet: true }); render(); },
  'bud-menu': t => buddyMenu(t.dataset.p || t.dataset.id),
  'bud-remove': t => buddyMenu(t.dataset.id, 'remove'),
  'bud-block': t => buddyMenu(t.dataset.id, 'block'),
  'bud-report': t => buddyMenu(t.dataset.id, 'report'),
  'bud-remove-yes': async t => { const me = cfg.me, o = t.dataset.id; closeModal(); const r = await sb.from('friendships').delete().eq('a', me < o ? me : o).eq('b', me < o ? o : me); toast(r.error ? 'Das hat nicht geklappt.' : 'Als Buddy entfernt'); await sync({ quiet: true }); location.hash = '#buddies'; },
  'bud-block-yes': async t => { closeModal(); const ok = await rpcDo('block_user', { other: t.dataset.id }, 'Blockiert'); if (ok) location.hash = '#buddies'; },
  'bud-report-yes': async t => { const why = (document.querySelector('input[name="rep-why"]:checked') || {}).value || '', block = $('#rep-block') && $('#rep-block').checked, id = t.dataset.id; closeModal();
    const r = await sb.from('reports').insert({ target_type: 'profile', target_id: id, reason: why.slice(0, 500) }); toast(r.error ? 'Melden hat nicht geklappt. Bitte später noch einmal.' : 'Danke, wir sehen es uns an.');
    if (block) { await rpcDo('block_user', { other: id }); location.hash = '#buddies'; } },
  'crew-create': async () => { const n = ($('#crew-name').value || '').trim(); CREWV.name = n; const e = $('#crew-err'); if (n.length < 2) { e.textContent = 'Bitte gib einen Namen mit mindestens 2 Zeichen ein.'; e.hidden = false; return; } const r = await rpcDo('create_crew', { crew_name: n }, `Crew ${n} gegründet`); if (r) { planKind = null; builder = null; render(); } },
  'crew-edit': () => { CREWV.edit = true; render(); setTimeout(() => { const i = $('#crew-rename'); if (i) i.focus(); }, 30); },
  'crew-rename': async () => { const n = ($('#crew-rename').value || '').trim(); CREWV.edit = false; if (!n || n === CREW.name) { render(); return; } const r = await sb.from('crews').update({ name: n }).eq('id', CREW.id); if (r.error) toast(/valid_name|check/.test(r.error.message || '') ? 'Bitte wähle einen anderen Namen.' : 'Umbenennen hat nicht geklappt.'); else toast('Crew umbenannt'); await sync({ quiet: true }); render(); },
  'crew-invite': () => { if (view !== 'crew') { location.hash = '#crew'; setTimeout(() => { CREWV.invite = true; render(); }, 50); return; } CREWV.invite = true; render(); },
  'crew-invite-no': () => { CREWV.invite = false; render(); },
  'crew-invite-yes': t => rpcDo('invite_to_crew', { friend: t.dataset.id }, `${pname(t.dataset.id)} eingeladen`),
  'crew-join': async t => { const r = await rpcDo('join_crew', { crew: t.dataset.id }, 'Willkommen in der Crew'); if (r) { planKind = null; builder = null; adoptCrewPlan(); } },
  'crew-inv-no': async t => { const r = await sb.from('crew_invites').delete().eq('crew_id', t.dataset.id).eq('user_id', cfg.me); toast(r.error ? 'Das hat nicht geklappt.' : 'Einladung abgelehnt'); await sync({ quiet: true }); render(); },
  'crew-rm': t => { CREWV.rm = t.dataset.id; render(); },
  'crew-rm-no': () => { CREWV.rm = null; render(); },
  'crew-rm-yes': t => { CREWV.rm = null; rpcDo('remove_from_crew', { other: t.dataset.id }, `${pname(t.dataset.id)} entfernt`); },
  'crew-leave': () => { CREWV.leave = true; render(); requestAnimationFrame(() => { const b = $('[data-act="crew-leave-yes"]'); if (b) b.scrollIntoView({ block: 'center' }); }); },
  'crew-leave-no': () => { CREWV.leave = false; render(); },
  'crew-leave-yes': async () => { CREWV.leave = false; const r = await rpcDo('leave_crew', {}, 'Du hast die Crew verlassen'); if (r) { planKind = null; startKind = null; builder = null; location.hash = '#buddies'; } },
  'goto-crewplan': () => { planKind = 'crew'; builder = null; },
  'id-sheet': () => idSheet(),
  'scan-type': () => { setTimeout(() => { const i = $('#bud-q'); if (i) i.focus(); }, 80); },
  'goal-open': () => goalSheet(),
  'goal-pick': t => { document.querySelectorAll('.wzb').forEach(b => { const on = b === t; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }); const s = $('[data-act="goal-save"]'); if (s) s.dataset.v = t.dataset.v; },
  // 3.10: Ziel ändern (Sheet EI-11). Gilt ab dem nächsten Training, der Verlauf bleibt.
  'vl-aim': t => { vlAimSel[t.dataset.id] = t.dataset.v; render(); },
  'aim-open': () => { AIMSEL = aimOf(); aimSheet(); },
  'aim-pick': t => { AIMSEL = t.dataset.v; aimSheet(); },
  'aim-save': () => { closeModal(); if (AIM_KEYS.includes(AIMSEL) && AIMSEL !== aimOf()) { addEvent('aim', { aim: AIMSEL }, `Ziel: ${AIM_NAME[AIMSEL]}`); toast(`Neues Ziel: ${AIM_NAME[AIMSEL]}`); } render(); },
  'goal-save': async t => { const n = int(t.dataset.v); closeModal(); const r = await sb.rpc('set_week_goal', { n }); if (r.error) { toast('Speichern hat nicht geklappt.'); return; } toast(r.data ? `Neues Wochenziel ${n} gilt ab Montag` : `Wochenziel: ${n}`); await sync({ quiet: true }); render(); },
  'health-yes': async () => { const ok = await setConsent('health', true); if (ok) healthOkSheet(); else closeModal(); },
  'health-go': () => { closeModal(); toast('Danke. Gesundheitsdaten werden gespeichert.'); const n = HEALTH_NEXT; HEALTH_NEXT = null; if (n) n(); else render(); },
  'health-no': async () => { await setConsent('health', false); lockVault(); healthNoSheet(); },
  'health-nook': () => { closeModal(); HEALTH_NEXT = null; if (HEALTH_KIND === 'pause') { if (PZS) PZS.reason = ''; pauseSheet(); } else if (view.startsWith('vault')) location.hash = '#profil'; else render(); },
  'vault-locked': () => healthSheet(() => { location.hash = '#vault'; }, 'vault'),
  'health-ask': () => healthSheet(() => render(), 'general'),
  'health-withdraw': () => healthWithdrawSheet(),
  'health-keep': async () => { closeModal(); if (await setConsent('health', false)) { lockVault(); toast('Widerrufen. Neue Einträge werden nicht mehr gespeichert.'); render(); } },
  'health-del': () => healthDeleteAll(),
  'stats-yes': async () => { closeModal(); if (await setConsent('analytics', true)) toast('Danke fürs Mithelfen'); },
  'stats-no': async () => { closeModal(); await setConsent('analytics', false); },
  'data-export': () => exportData(),
  'data-share': () => shareData(),
  'del-ask': () => deleteSheet(),
  'del-yes': async () => { closeModal(); const r = await sb.rpc('request_account_deletion'); if (r.error) { toast('Das hat nicht geklappt. Bitte später noch einmal.'); return; } if (isOwner()) await sb.rpc('leave_crew'); toast('Löschung beantragt. Du wirst abgemeldet.'); setTimeout(() => actions['logout-yes'](), 800); },
  'del-cancel': async () => { const r = await sb.rpc('cancel_account_deletion'); if (r.error) { toast('Das hat nicht geklappt.'); return; } toast('Löschung zurückgenommen. Schön, dass du bleibst.'); await sync({ quiet: true }); render(); },
  'fb-kind': t => { FB.kind = t.dataset.v; const txt = ($('#fb-text') || {}).value || ''; render(); const ta = $('#fb-text'); if (ta) ta.value = txt; },
  'fb-send': async () => { const text = ($('#fb-text').value || '').trim(); if (text.length < 3) { toast('Schreib uns kurz, worum es geht.'); return; } FB.meta = $('#fb-meta').checked;
    const r = await sb.from('feedback').insert({ kind: FB.kind, text: text.slice(0, 4000), app_version: FB.meta ? APP_VERSION : null, platform: FB.meta ? (/iPhone|iPad/.test(navigator.userAgent) ? 'iOS' : 'Web') : null });
    if (r.error) { toast('Senden hat nicht geklappt. Bitte später noch einmal.'); return; } toast('Danke für dein Feedback!'); navBack('einstellungen'); },
  'note-more': t => { const k = t.dataset.v; if (NOTE_OPEN.has(k)) NOTE_OPEN.delete(k); else NOTE_OPEN.add(k); const c = t.closest('[data-card]'); if (view === 'training' && draft && c) rerenderCard(+c.dataset.card); else safeRender(); },
  'note-edit': t => openNoteMenu(t.dataset.id, 'edit'),
  'note-del': t => openNoteMenu(t.dataset.id, 'del'),
  'note-del-yes': t => { deleteNote(t.dataset.id); closeModal(); toast('Notiz gelöscht'); safeRender(); notesSync(); },
  'note-copy': t => { const n = liveNotes().find(x => x.id === t.dataset.id); try { navigator.clipboard.writeText(n.body); toast('Kopiert'); } catch (e) {} closeModal(); },
  'note-report': t => reportNote(t.dataset.id),
  nfilt: t => { notesFilter3[t.dataset.k] = t.dataset.v; noteFocusEnd(); render(); },
  bsave: () => savePlan(),
  'w-edit': t => { const w = wById(t.dataset.id); if (!w || (w.person !== cfg.me && !LS.get('dev', false))) return; openEdit(w); },
  'ed-addex': () => edPickForm('add'),
  'ed-rmex': t => { const i = +t.dataset.i; draft.items[i].ask = true; rerenderCard(i); },
  'ed-rmex-no': t => { const i = +t.dataset.i; draft.items[i].ask = false; rerenderCard(i); },
  'ed-rmex-yes': t => { draft.items.splice(+t.dataset.i, 1); saveDraft(); render(); },
  'ed-save': () => saveEdit(),
  'ed-cancel': () => { const ref = draft && draft.ref; draft = null; LS.set('edraft', null); location.hash = ref ? '#training-log:' + encodeURIComponent(ref) : '#verlauf'; },
  'lib-g': t => { LIBV.group = t.dataset.v; const l = $('#lib-list'); if (l) l.innerHTML = libListHTML(); },
  'lib-open': t => libForm(libGet(t.dataset.id), { tk: 'y' }),
  'lib-new': () => libForm(null, { name: LIBV.q, tk: 'y' }),
  'lib-tpl': t => { const o = LF && LF.opts; libForm(null, { ...(o || {}), tpl: t.dataset.id }); },
  'lib-suggest': t => libSuggest(t.dataset.id),
  'lib-edit': t => { pkKeep(); const snap = PK, back = () => { PK = snap; snap.reopen(); }; libForm(libGet(t.dataset.id), { tk: DAY_TONE[snap.day], done: back, cancel: back }); },
  'lib-merge': () => { if (LF && LF.id) libMergeForm(LF.id); },
  'lib-unmerge': t => { const y = st().lib[t.dataset.id]; if (!y || y.owner !== cfg.me) return; const cur = LF && LF.id, o = LF && LF.opts; libSaveOwn({ ...y, into: '' }); toast(`${y.name} ist wieder eigenständig`); if (cur) libForm(st().lib[cur], o); },
  'lib-hide': () => libAct('hide'),
  'lib-show': () => libAct('show'),
  'lib-del': () => libAct('del'),
  'lf-use': t => { const o = LF && LF.opts; if (o && o.done && PK) { LF = null; o.done(t.dataset.id); } else libForm(libGet(t.dataset.id)); },
  'pk-g': t => { PK.group = t.dataset.v; renderPick(); },
  'pk-pick': t => { PK.sel = t.dataset.id; renderPick(); if (PK.onSel) PK.onSel(libGet(PK.sel)); },
  'pk-clear': () => { PK.sel = ''; renderPick(); if (PK.onSel && PK.ctx === 'merge') PK.onSel(); const q = $('#pk-q'); if (q) q.focus(); },
  'pk-new': () => { pkKeep(); const snap = PK; libForm(null, { name: PK.q, tk: DAY_TONE[PK.day], done: id => { PK = snap; PK.sel = id; PK.q = ''; if (PK.ctx === 'ss') { const L = libGet(id); if (L && L.type === 'ca') { PK.sel = ''; snap.reopen(); } else ssTake(false); return; } snap.reopen(); if (PK && PK.ctx === 'swap' && PK.onSel) PK.onSel(libGet(id)); }, cancel: () => { PK = snap; snap.reopen(); } }); },
  'me-pick': t => { const k = t.dataset.m; if (LABEL_VIEW[k]) musEd.view = LABEL_VIEW[k]; else if (FRONT_IDS.has(k) && !BACK_IDS.has(k)) musEd.view = 'front'; else if (BACK_IDS.has(k) && !FRONT_IDS.has(k)) musEd.view = 'back'; const m2 = musEd.m; if (m2.p.includes(k)) { m2.p = m2.p.filter(y => y !== k); m2.s.push(k); } else if (m2.s.includes(k)) m2.s = m2.s.filter(y => y !== k); else m2.p.push(k); musEdRender(k); },
  'w-del': t => { wDelAsk = t.dataset.id; render(); },
  'w-del-no': () => { wDelAsk = null; render(); },
  'w-del-yes': t => {
    const w = wById(t.dataset.id); if (!w || w.person !== cfg.me) return;
    addEvent('workout_edit', { ref: w.id, deleted: true }, `${dl(w.data.day)} vom ${fmtDate(w.ts)} gelöscht`);
    wDelAsk = null; toast('Training gelöscht'); navBack('verlauf');
  },
  goprof: (t, e) => { e.preventDefault(); e.stopPropagation(); location.hash = '#profil' + (t.dataset.p === cfg.me ? '' : ':' + t.dataset.p); },
  'spot-open': () => openViewer(),
  'sp-shoot': () => shoot(),
  'sp-flip': () => { SPOT.facing = SPOT.facing === 'user' ? 'environment' : 'user'; startCamera(); },
  'sp-cancel': () => { closeEditor(); location.hash = '#kamera'; },
  'sp-text': () => { if (SPOT.ed.editing) endText(); else editText(); },
  'sp-dark': () => { endText(); SPOT.ed.dark = !SPOT.ed.dark; render(); },
  'sp-bar': () => { endText(); SPOT.ed.bar = !SPOT.ed.bar; render(); },
  'sp-send': () => sendSpot(),
  'sv-close': () => closeViewer(),
  'sv-prof': (t, e) => { e.preventDefault(); const p = SPOT.view && SPOT.view.list[SPOT.view.i].person; closeViewer(); if (p) location.hash = '#profil:' + p; },
  'sv-react': t => { const v = SPOT.view; if (!v) return; spotReact(v.list[v.i], t.dataset.v); },
  'sv-compose': t => svCompose(t.dataset.v),
  'sv-c-x': () => svComposeEnd(),
  'sg-save': t => {
    const id = t.dataset.id, rs = spotReactions(id);
    if (!rs.length) { saveSpotToPhotos(id, false); return; }
    const who = [...new Set(rs.map(r => r.p))];
    sheet(`<h2>In Fotos sichern</h2><p class="muted" style="margin:0">${esc(who.join(' und '))} ${who.length === 1 ? 'hat' : 'haben'} auf diesen Spot reagiert. Sollen die Reaktionen mit aufs Bild?</p>
      <div class="btnrow col"><button class="btn primary" data-act="sg-save-go" data-id="${esc(id)}" data-v="plain">Nur das Foto</button><button class="btn" data-act="sg-save-go" data-id="${esc(id)}" data-v="react">Mit Reaktionen</button></div>
      <span class="small muted" style="text-align:center">Ohne Reaktionen fragt die App nicht nach und sichert direkt.</span>`);
  },
  'sg-save-go': t => { $('#modal').innerHTML = ''; saveSpotToPhotos(t.dataset.id, t.dataset.v === 'react'); },
  'chat-new': () => chatNewSheet(),
  'spot-replay': t => openSpotReplay(t.dataset.id),
  'cm-del': t => {
    const m = CHAT.msgs.find(x => x.id === t.dataset.id); if (!m) return;
    sheet(`<h2>Nachricht löschen?</h2><div class="cdel-prev">${esc(m.text)}</div><p class="muted" style="margin:0">Sie verschwindet bei dir und bei ${nm(m.to)}.</p>
      <div class="btnrow col"><button class="btn danger" data-act="cm-del-yes" data-id="${esc(m.id)}">Für beide löschen</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`);
  },
  'cm-del-yes': t => { $('#modal').innerHTML = ''; chatDelete(t.dataset.id); },
  'sw-carry': () => swapDo('carry'),
  'sw-both': () => swapDo('both'),
  'sw-back': () => { const q = SWAPQ; SWAPQ = null; if (q && PK) swapForm(q.i, true); else $('#modal').innerHTML = ''; },
  'chat-open': t => { $('#modal').innerHTML = ''; location.hash = '#chat:' + encodeURIComponent(t.dataset.p); },
  'sg-del': t => { SPOT.galDel = t.dataset.id; render(); },
  'sg-del-no': () => { SPOT.galDel = null; render(); },
  'sg-del-yes': t => deleteSpot(t.dataset.id),
  'cam-del': t => {
    const g = SPOT.gallery.find(x => x.id === t.dataset.id); if (!g) return;
    const seen = others().some(o => spotSeenBy(g.id, o));
    sheet(`<div class="spdel"><img src="${spotUrl(g)}" alt="Spot vom ${fmtDate(g.created)}"><h2>Spot löschen?</h2>
      <span class="mono muted small">${relDay(g.created)} · ${fmtTime(g.created)}${seen ? ' · gesehen' : g.shared ? ' · noch nicht gesehen' : ' · noch nicht gesendet'}</span>
      <p class="muted" style="margin:0">Der Spot verschwindet aus deiner Galerie.${!seen ? ' Wer ihn noch nicht gesehen hat, bekommt ihn nicht mehr zu sehen.' : ''}</p></div>
      <div class="btnrow col"><button class="btn danger" data-act="cam-del-yes" data-id="${esc(g.id)}">Löschen</button><button class="btn ghost" data-act="mclose">Abbrechen</button></div>`);
  },
  'cam-del-yes': async t => { $('#modal').innerHTML = ''; await deleteSpot(t.dataset.id, '#kamera'); },
  mclose: () => closeModal(),
  'hub-erm': () => hubErm(),
  'hub-ca': () => hubCa(),
  'hub-sig': t => hubSig(t.dataset.v),
  'hub-lg': t => hubLegend(t.dataset.k),
  'hub-mus': t => hubMus(t.dataset.g),
  'hub-more': () => { hubAllOpen = !hubAllOpen; render(); },
  'hub-apply': () => hubApplyPlan(),
  'hub-plan': () => { closeModal(); location.hash = '#plan'; },
  'hub-go': t => { const sp = HUB_STEPS[+t.dataset.n]; if (sp) hubGo(sp); },
  'hub-all': () => { const sp = HUB_STEPS[0]; if (sp && sp.hub) hubApplyAll(sp.hub.g); },
  'unit-set': t => { const v = t.dataset.v; if (unitAll() === v) return; addEvent('gym', { unit: v }, `Einheit: ${v}`); render(); toast(v === 'lb' ? 'Gewichte jetzt in lb. Gespeichert wird weiter in kg.' : 'Gewichte jetzt in kg'); },
  'set-edit': t => { const k = t.dataset.k; SET_EDIT = SET_EDIT === k ? '' : k; render(); const i = $('#se-in'); if (i) i.focus(); },
  'set-save': t => {
    const k = t.dataset.k, v = $('#se-in').value.trim(), kg = v === '' ? null : r2(fromU(num(v), unitAll()));
    if (k.startsWith('bar:')) {
      const g = k.slice(4); if (kg == null || !(kg >= 0 && kg <= 100)) { toast('Bitte ein Gewicht zwischen 0 und 100 kg eintragen.'); return; }
      if (kg !== barW(g)) rebaseDraft(() => addEvent('gym', { bars: { [g]: kg } }, `${(GEAR.find(z => z[0] === g) || [0, ''])[1]}: ${fmtN(kg)} kg`));
    } else if (k.startsWith('ew:')) {
      const id = k.slice(3), dv = emptyDevices().find(y => y.key === id), x = { id, name: dv ? dv.name : '' };
      if (kg != null && !(kg >= 0 && kg <= 500)) { toast('Bitte ein Gewicht zwischen 0 und 500 kg eintragen.'); return; }
      const e = emptyOf(id); if (!e || (e.kg == null) !== (kg == null) || e.kg !== kg) saveEmpty(x, kg);
    }
    SET_EDIT = ''; render();
  },
  'plate-tg': t => { const u = unitAll(), p = num(t.dataset.v), cur = myPlates(u), next = cur.includes(p) ? cur.filter(z => z !== p) : [...cur, p]; if (!next.length) { toast('Mindestens eine Scheibe muss bleiben.'); return; } const was = platesInfo().from; savePlates(u, next.sort((a, b) => b - a)); if (was) render(); else t.setAttribute('aria-pressed', String(next.includes(p))); }, // 3.9.9.5: nur den Chip umschalten statt die Seite neu zu bauen (Tipps gingen auf dem iPhone verloren)
  'dds-bg': (t, e) => { if (e.target === t) ddsClose(); },
  'dds-x': () => ddsClose(),
  'dds-pick': t => { const o = DDS, w = $('#dds input[name="gwho2"]'); if (!o) return; const who = w ? w.value : ''; ddsClose(); o.pick(t.dataset.v, who); },
  'ddl-pick': t => { const o = DDL; if (!o) return; const k = t.dataset.v; ddClose(true); if (k !== o.on) o.pick(k); if (o.plan && o.plan.on && o.commit) o.commit(o.plan); },
  'ddl-who': t => { if (DDL && DDL.plan) { DDL.plan.who = t.dataset.v; ddDraw(); } },
  'fg-gear': () => { const L = FG.L, g = $('#f-gear').value;
    ddSheet({ eyebrow: L.name, title: 'Gerät', tk: FG.tk, on: g, rows: gearsOf(L).map(k => { const n = histN(cfg.me, L.id, 'kg', h => h.g === k), bar = k === 'lh' || k === 'sz'; return { k, o: gearO(k), pen: bar, sub: bar ? fmtU(barW(k)) + (n ? ' · ' + unitsTxt(n) : '') : unitsTxt(n) }; }), pick: k => fgSet({ g: k }) }); },
  'fg-grip': () => { const L = FG.L, g = $('#f-gear').value, gr = $('#f-grip').value;
    ddSheet({ eyebrow: L.name + (g ? ' · ' + GEAR_CHIP[g] : ''), title: 'Griff', tk: FG.tk, on: gr, who: FG.crew && !FG.noWho ? FG.who : '', rows: gripRows(libX(L, g), g).map(([k, o]) => ({ k, o, sub: unitsTxt(histN(cfg.me, L.id, L.type, h => h.gr === k && (!g || h.g === g))) })), pick: (k, who) => fgSet({ gr: k, who }) }); },
  'gear-pen': t => {
    const k = t.dataset.v, pop = $('#gp-' + k), was = t.getAttribute('aria-expanded') === 'true';
    document.querySelectorAll('#dds [data-act="gear-pen"]').forEach(b => { b.setAttribute('aria-expanded', 'false'); const p = $('#gp-' + b.dataset.v); p.hidden = true; p.innerHTML = ''; });
    if (was) return;
    const u = unitAll(), lab = (GEAR.find(z => z[0] === k) || [0, ''])[1];
    t.setAttribute('aria-expanded', 'true'); pop.hidden = false;
    pop.innerHTML = `<div class="card gpop"><div class="rowbetween"><b>${esc(lab)} · Gewicht</b><span class="small muted">in deinem Studio</span></div><div class="gpr"><span class="field"><input id="gp-in" inputmode="decimal" autocomplete="off" value="${fmtIn(roundU(toU(barW(k), u), u))}" aria-label="Gewicht ${esc(lab)} in ${u}"><span>${u}</span></span><button type="button" class="btn small primary" data-act="gear-pen-ok" data-v="${k}">Fertig</button></div><span class="small muted">Gilt für alle Übungen mit ${esc(lab)}. Dein Verlauf wird mit dem neuen Gewicht neu gerechnet.</span></div>`;
  },
  'gear-pen-ok': t => {
    const k = t.dataset.v, v = $('#gp-in').value.trim(), kg = r2(fromU(num(v), unitAll()));
    if (!v || !(kg >= 0 && kg <= 100)) { $('#gp-in').focus(); toast('Bitte ein Gewicht zwischen 0 und 100 kg eintragen.'); return; }
    if (kg !== barW(k)) rebaseDraft(() => addEvent('gym', { bars: { [k]: kg } }, `${(GEAR.find(z => z[0] === k) || [0, ''])[1]}: ${fmtN(kg)} kg`));
    const sm = $('#gw-' + k); if (sm) sm.textContent = [fmtU(kg), ...sm.textContent.split(' · ').slice(1)].join(' · ');
    const p = $('#gp-' + k); p.hidden = true; p.innerHTML = ''; document.querySelectorAll('#dds [data-act="gear-pen"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  },
  // Training: Griff und Gerät
  'tr-grip': t => gripMenu(+t.dataset.i),
  'ss-grip': t => gripMenu(+t.dataset.i, 236),
  'ss-cut': t => ssCut(+t.dataset.i),
  'ss-swap': t => ssSwap(+t.dataset.i),
  'ss-add': t => { const i = +t.dataset.i; [i, i + 1].forEach(k => { const it = draft.items[k]; it.sets.forEach((s, j) => readSetInputs(k, j)); const l = it.sets[it.sets.length - 1]; it.sets.push(blankSet(null, { w: l ? l.w : '', neg: l ? l.neg : false, alt: l ? l.alt : '', add: true })); }); saveDraft(); rerenderCard(i); },
  'ss-del': t => { const i = +t.dataset.i, n = Math.max(draft.items[i].sets.length, draft.items[i + 1].sets.length); [i, i + 1].forEach(k => { const it = draft.items[k]; it.sets.forEach((s, j) => readSetInputs(k, j)); if (it.sets.length === n && !it.sets[n - 1].done) it.sets.pop(); }); saveDraft(); rerenderCard(i); },
  'ss-rm-yes': t => { draft.items.splice(+t.dataset.i, 2); saveDraft(); render(); },
  'tr-gear': t => { const i = +t.dataset.i, x = draft.items[i].ex; ddOpen({ sel: `#${t.id}`, on: xg(x), rows: gearsOf(x).map(k => [k, gearO(k)]), pick: k => setExGear(i, k) }); },
  // Verlauf
  'vl-gear': t => { const id = t.dataset.id, V = vlSelOf(id); ddSheet({ eyebrow: V.name, title: 'Gerät', tk: V.tk, on: V.g, rows: V.glist.map(k => ({ k, o: gearO(k), sub: unitsTxt(histN(cfg.me, id, 'kg', h => h.g === k)) })), pick: k => { vlGear[id] = k; render(); } }); },
  'vl-grip': t => { const id = t.dataset.id, V = vlSelOf(id); ddSheet({ eyebrow: V.name + (V.g ? ' · ' + GEAR_CHIP[V.g] : ''), title: 'Griff', tk: V.tk, on: V.gr, rows: V.grips.map(k => ({ k, o: GRIPS[k], sub: unitsTxt(histN(cfg.me, id, V.type0, h => h.gr === k && (!V.g || h.g === V.g))) })), pick: k => { vlGrip[id] = k; render(); } }); },
  'vl-go': t => { const id = t.dataset.id; if (t.dataset.g) vlGear[id] = t.dataset.g; if (t.dataset.gr) vlGrip[id] = t.dataset.gr; },
  'gk-open': t => gkOpen(t.dataset.id),
  'gk-dd': t => ddOpen({ sel: '#gk-dd', on: GK.to, rows: GK.opts.map(k => [k, GRIPS[k]]), pick: k => { GK.to = k; gkDraw(); } }),
  'gk-all': () => { GK.sel = new Set(GK.sel.size === GK.list.length ? [] : GK.list.map(h => h.wid)); gkDraw(); },
  'gk-m': t => { const ws = GK.list.filter(h => h.ts.slice(0, 7) === t.dataset.m).map(h => h.wid), all = ws.every(w => GK.sel.has(w)); ws.forEach(w => (all ? GK.sel.delete(w) : GK.sel.add(w))); gkDraw(); },
  'gk-w': t => { const w = t.dataset.w; GK.sel.has(w) ? GK.sel.delete(w) : GK.sel.add(w); gkDraw(); },
  'gk-who': t => { GK.who = t.dataset.v; gkDraw(); },
  'gk-save': () => gkSave(),
  // 3.11: Satzart je Übung beim Ziel Ausdauer (Zeit oder Wiederholungen), gilt ab sofort und für die nächsten Trainings
  exmode: t => {
    const i = +t.dataset.i, it = draft && draft.items[i]; if (!it) return; const m = t.dataset.v;
    if ((m === 't') === !!it.ex.kt) return;
    if (it.sets.some(z => z.done)) { toast('Erst für die nächsten Trainings: hier sind schon Sätze abgehakt.'); addEvent('exmode', { exId: it.ex.id, m }, `${it.ex.name}: ${m === 't' ? 'Gewicht × Zeit' : 'Wiederholungen'}`); return; }
    addEvent('exmode', { exId: it.ex.id, m }, `${it.ex.name}: ${m === 't' ? 'Gewicht × Zeit' : 'Wiederholungen'}`);
    const base = (planOf(cfg.me, draft.plan)[draft.day] || EMPTY_DAY).exercises.find(y => y.id === it.ex.id) || { ...it.ex, kt: 0 };
    const ex = clone(base); delete ex.kt;
    const n = newItem(ex, draft.deload); n.cfg = true; n.swappedFrom = it.swappedFrom; n.swapBy = it.swapBy; n.extra = it.extra;
    draft.items[i] = n; saveDraft(); rerenderCard(i);
  },
  'unit-ex': t => { const it = draft && draft.items[+t.dataset.i]; if (!it) return; const v = t.dataset.v; if (unitOf(it.ex) === v) return; addEvent('gym', { uex: { [it.ex.id]: v === unitAll() ? '' : v } }, `Einheit ${it.ex.name}: ${v}`); snapSets(it); saveDraft(); rerenderCard(+t.dataset.i); },
  mentor: t => { if (draft) openMentor(+t.dataset.i); },
  'empty-open': t => { if (draft) emptySheet(+t.dataset.i); },
  'empty-unknown': t => { const i = +t.dataset.i; saveEmpty(draft.items[i].ex, null); closeModal(); rerenderCard(i); toast('Okay, es zählen nur die Scheiben'); },
  'empty-fix': t => { const a = LS.get('notice.ack', {}); a[t.dataset.id] = 1; LS.set('notice.ack', a); SET_EDIT = 'ew:' + t.dataset.k; location.hash = '#studio'; render(); setTimeout(() => { const i = $('#se-in'); if (i) { i.focus(); i.scrollIntoView({ block: 'center' }); } }, 60); },
  'mclose-bg': (t, e) => { if (e.target === t) closeModal(); },
  pin: t => { if (VAULT.pin.length >= 4) return; VAULT.pin += t.dataset.v; VAULT.msg = ''; if (VAULT.pin.length === 4) { render(); pinComplete(); } else render(); },
  'pin-del': () => { VAULT.pin = VAULT.pin.slice(0, -1); render(); },
  'v-lock': () => { lockVault(); navBack('profil'); },
  'v-del': t => { VAULT.del = t.dataset.id; render(); },
  'v-del-no': () => { VAULT.del = null; render(); },
  'rk-copy': async () => { try { await navigator.clipboard.writeText(VAULT.showKey); toast('Schlüssel kopiert'); } catch (e) { const r = document.createRange(); r.selectNodeContents($('#rk-show')); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('Markiert. Jetzt über „Kopieren“ kopieren.'); } },
  'rk-done': () => { const m = vmeta(); if (m) { m.saved = true; LS.set('vault.' + cfg.me, m); } VAULT.showKey = null; if (VAULT.from) { navBack('einstellungen'); return; } loadVault().then(render); }, // 3.9.9.5: aus den Einstellungen geöffnet → dorthin zurück
  'rk-restore': () => startRestore(),
  'v-showkey': () => { lockVault(); VAULT.wantKey = true; VAULT.from = view; location.hash = '#vault'; render(); },
  'v-del-yes': async t => { await deleteVaultEntry(t.dataset.id); if (VAULT.urls[t.dataset.id]) { URL.revokeObjectURL(VAULT.urls[t.dataset.id]); delete VAULT.urls[t.dataset.id]; } VAULT.del = null; await loadVault(); toast('Bild gelöscht'); render(); },
  'v-change': () => { lockVault(); VAULT.mode = 'old'; VAULT.from = view; location.hash = '#vault'; render(); },
  'acct-copy': () => { try { navigator.clipboard.writeText('#' + PROFILES[cfg.me].buddy_id); toast('Buddy-ID kopiert'); } catch (e) {} },
  // 3.9.5: Abmelden fragt im Sheet nach. Offene Einträge werden vorher gesendet; geht das nicht, warnt das Sheet.
  'logout-ask': () => logoutSheet(false),
  'logout-no': () => closeModal(),
  'logout-try': async t => {
    t.disabled = true; t.textContent = 'Moment …';
    const open = () => pending.filter(p => !seenIds.has(p.id)).length;
    if (open()) { try { await Promise.race([sync({ quiet: true }), new Promise(r => setTimeout(r, 8000))]); } catch (e) { /* unten geprüft */ } }   // höchstens 8 s warten
    if (open() || draft) return logoutSheet(true);
    actions['logout-yes']();
  },
  'logout-yes': async () => {
    closeModal(); LOGOUT_MANUAL = true;
    try { await sb.auth.signOut(); } catch (e) { /* offline: lokal trotzdem abmelden */ }
    const me = cfg.me; lockVault();
    ['chat.msgs.', 'chat.read.', 'chat.key.', 'chat.tomb.'].forEach(k => localStorage.removeItem('hb.' + k + me));
    events = []; pending = []; lastSeq = 0; lastSync = null; seenIds = new Set(); saveLog(); LS.set('lastSync', null);
    cfg = { me: '', url: '', key: '' }; LS.set('cfg', cfg); LS.set('acct.email', ''); PROFILES = {}; CREW = null; LS.set('profiles', {}); LS.set('crew', null); computePeople(); LS.set('people.full', []); LS.set('social', null); CONSENTS = {}; LS.set('consents', {}); LS.set('stats.asked', false); SOCIAL = { incoming: [], outgoing: [], invites: [], crewInvites: [], crewMeta: null }; NOTES = []; saveNotes(); LIBQ = []; LS.set('lib.q', []);
    CHAT.msgs = []; CHAT.hold = []; CHAT.loaded = false; CK.state = 'none'; CK.for = null; logoutAsk = false; builder = null; draft = null; saveDraft(); invalidate();
    LS.set('onb', {}); Object.assign(ONB, { step: 'welcome', code: '', err: '', busy: false, uid: null, relogin: false }); LOGOUT_MANUAL = false;
    location.hash = ''; render();
  },
  'onb-go': t => onbGo(t.dataset.v),
  'onb-back': t => onbGo(t.dataset.v),
  'onb-send': async () => {
    const em = ONB.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { ONB.err = 'Bitte gib eine gültige E-Mail-Adresse ein.'; return render(); }
    ONB.busy = true; ONB.err = ''; render();
    const r = await sb.auth.signInWithOtp({ email: em, options: { shouldCreateUser: true } });
    ONB.busy = false;
    if (r.error) { ONB.err = sbMsg(r.error); return render(); }
    ONB.email = em; ONB.code = ''; if (ONB.step === 'code') { toast('Neuer Code ist unterwegs'); render(); } else onbGo('code');
  },
  'onb-verify': async () => {
    if (ONB.code.length !== 6) return;
    ONB.busy = true; ONB.err = ''; render();
    const r = await sb.auth.verifyOtp({ email: ONB.email, token: ONB.code, type: 'email' });
    if (r.error) { ONB.busy = false; ONB.err = sbMsg(r.error); ONB.code = ''; return render(); }
    try { await onbAfterLogin(); } catch (e) { ONB.busy = false; ONB.err = sbMsg(e); render(); }
  },
  'onb-invite': async () => {
    const v = (($('#onb-in') || {}).value || '').trim(); if (!v) { ONB.err = 'Bitte gib deinen Code ein.'; return render(); }
    ONB.busy = true; ONB.err = ''; render();
    const r = await sb.rpc('redeem_invite', { c: v }), d = r.data || {};
    if (r.error || d.error) { ONB.busy = false; ONB.err = d.error || 'Das hat nicht geklappt. Bitte noch einmal.'; return render(); }
    await loadAccess();
    let who = 'Manu'; if (d.inviter) { const q = (await sb.from('profiles').select('name').eq('id', d.inviter).maybeSingle()).data; if (q && q.name) who = q.name; }
    ONB.inviter = who; ONB.busy = false;
    if (cfg.me) { toast(`Du bist dabei. ${who} ist jetzt dein Buddy.`); ONB.step = 'welcome'; onbSave(); sync({ overlay: true }); render(); return; }
    toast(`${who} ist jetzt dein Buddy`);
    try { await onbNext(); } catch (e) { ONB.busy = false; ONB.err = sbMsg(e); render(); }
  },
  'inv-other': async () => { try { await sb.auth.signOut(); } catch (e) {} ONB.inv = false; ONB.code = ''; LS.set('access', null); ACCESS = null; if (cfg.me) { cfg = { me: null }; LS.set('cfg', cfg); } onbGo('email'); },
  'inv-create': async () => { INV.busy = true; render(); const r = await sb.rpc('create_invite'); INV.busy = false;
    if (r.error) { toast('Code erstellen hat nicht geklappt.'); render(); return; }
    INV.created = Array.isArray(r.data) ? r.data[0] : r.data; render(); invLoad(); },
  'inv-share': t => invShare(t.dataset.v),
  'inv-copy': async t => { try { await navigator.clipboard.writeText(t.dataset.v); toast('Code kopiert'); } catch (e) { toast('Kopieren hat nicht geklappt'); } },
  'inv-del': async t => { const r = await sb.rpc('delete_invite', { c: t.dataset.v }); if (r.error) { toast('Löschen hat nicht geklappt.'); return; } if (INV.created && INV.created.code === t.dataset.v) INV.created = null; toast('Code gelöscht'); invLoad(); },
  'onb-name': async () => {
    if (!nameOk(ONB.name)) return;
    ONB.busy = true; ONB.err = ''; render();
    const { data: u } = await sb.auth.getUser();
    const r = await sb.from('profiles').update({ name: ONB.name }).eq('id', u.user.id);
    if (r.error) { ONB.busy = false; ONB.err = sbMsg(r.error); return render(); }
    onbGo('aim');
  },
  'onb-aim': t => { ONB.aim = t.dataset.v; onbSave(); render(); },
  'onb-exp': t => { ONB.exp = t.dataset.v; if (ONB.exp === 'neu') ONB.back = false; onbSave(); render(); },
  'onb-expok': () => { if (!EXP_KEYS.includes(ONB.exp)) return; LS.set('onb.aim', { aim: ONB.aim, exp: ONB.exp, back: !!ONB.back }); onbGo('goal'); },
  'onb-goal': t => { ONB.goal = +t.dataset.v; onbSave(); render(); },
  'onb-goalok': async () => {
    ONB.busy = true; render();
    const r = await sb.rpc('set_week_goal', { n: ONB.goal });
    if (r.error) { ONB.busy = false; ONB.err = sbMsg(r.error); return render(); }
    onbGo('privacy');
  },
  'onb-privacy': async () => {
    if (!ONB.ok || !ONB.age) return;
    ONB.busy = true; render();
    const r = await sb.from('consents').insert({ kind: 'privacy', version: '2', granted: true });
    if (r.error) { ONB.busy = false; ONB.err = sbMsg(r.error); return render(); }
    const { data: u } = await sb.auth.getUser();
    ONB.buddy = ((await sb.from('profiles').select('buddy_id').eq('id', u.user.id).maybeSingle()).data || {}).buddy_id || '';
    onbGo(pkOK() ? 'passkey' : 'buddy');
  },
  // Passkey
  'onb-pk': async () => {
    ONB.err = ''; ONB.busy = true; render();
    let res;
    try { res = await pkLogin(); } catch (e) { ONB.busy = false; ONB.err = e && e.name === 'NotAllowedError' ? 'Kein Passkey gefunden. Melde dich mit deiner E-Mail an.' : (pkErrText(e) || ''); render(); pkConditional(); return; }
    await onbPasskeyDone(res);
  },
  'onb-pkset': async () => {
    ONB.busy = true; ONB.err = ''; render();
    try { await pkRegister(ONB.uid); toast('Passkey eingerichtet'); onbGo('buddy'); } catch (e) { ONB.busy = false; ONB.err = pkErrText(e); render(); }
  },
  'pk-setup': async t => {
    if (t) t.disabled = true;
    try { await pkRegister(cfg.me); toast('Passkey eingerichtet'); } catch (e) { const m = pkErrText(e); if (m) toast(m); }
    render();
  },
  'pk-later': () => { LS.set('pk.offer', false); render(); },
  'onb-postnext': () => onbPostNext(),
  'onb-rkey': async () => {
    const raw = rkDecode(($('#onb-in') || {}).value);
    if (!raw) { ONB.err = 'Der Schlüssel hat 32 Zeichen (8 Gruppen à 4). Bitte prüfe deine Eingabe.'; return render(); }
    ONB.busy = true; ONB.err = ''; render();
    try {
      const k = await rawKeys(raw);
      const list = ((await call({ action: 'vault_list' })).entries || []).filter(c => !/^[gk]-/.test(c.id));
      if (list.length) {
        const last = list.slice().sort((a, b) => String(b.created).localeCompare(String(a.created)))[0];
        const e = JSON.parse((await call({ action: 'vault_get', id: last.id })).chunks.join(''));
        try { await decBytes(k.dk, e.miv, b64d(e.meta)); } catch (x) { throw { code: 'vault_denied' }; }
      } else {
        // nur Chats gesichert: der Schlüssel muss den Chat-Schlüssel öffnen
        const c = await sb.from('vault').select('body').eq('user_id', cfg.me).eq('id', 'k-chat').maybeSingle();
        if (c.data) { const b = JSON.parse(c.data.body); try { await decJSON(k.dk, b.iv, b64d(b.ct)); } catch (x) { throw { code: 'vault_denied' }; } }
      }
      ONB.raw = raw; ONB.pin1 = ''; onbGo('newpin');
    } catch (e) { ONB.busy = false; ONB.err = e.code === 'vault_denied' ? 'Dieser Schlüssel passt nicht zu deinem Vault.' : 'Keine Verbindung. Bitte später noch einmal versuchen.'; render(); }
  },
  'onb-age': async () => {
    if (!ONB.ok || !ONB.age) return;
    ONB.busy = true; render();
    const r = await sb.from('consents').insert({ kind: 'privacy', version: '2', granted: true });
    if (r.error) { ONB.busy = false; ONB.err = sbMsg(r.error); return render(); }
    LS.set('age.ok.' + cfg.me, true); onbPostNext();
  },
  'onb-copy': () => { try { navigator.clipboard.writeText('#' + ONB.buddy); toast('Buddy-ID kopiert'); } catch (e) {} },
  'onb-done': async t => { const { data: u } = await sb.auth.getUser(); onbFinish(u.user.id, t.dataset.v); },
};
document.addEventListener('click', e => {
  if (e.target.id === 'vn-file') VAULT.picking = Date.now(); // Kamera/Fotoauswahl: Vault währenddessen nicht sperren
  const t = e.target.closest('[data-act]');
  if (!t || !actions[t.dataset.act]) return;
  if (t.tagName === 'BUTTON' && t.type !== 'submit') e.preventDefault();
  if (view === 'bearbeiten' && edraft) withEd(() => actions[t.dataset.act](t, e));
  else actions[t.dataset.act](t, e);
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'sv-in' && e.key === 'Enter' && !e.shiftKey && SPOT.view && SPOT.view.compose === 'emoji') { e.preventDefault(); svSubmit(); }
});
document.addEventListener('submit', e => {
  if (e.target.id === 'exform') { e.preventDefault(); submitExercise(e.target); }
  if (e.target.id === 'ssform') { e.preventDefault(); submitSS(); }
  if (e.target.id === 'sspick') e.preventDefault();
  if (e.target.id === 'emptyform') { e.preventDefault(); const i = +e.target.dataset.i, it = draft && draft.items[i]; if (!it) return; const v = $('#ew-in').value.trim(); if (!v || !(num(v) >= 0)) { $('#ew-in').focus(); toast('Trag das Leergewicht ein oder tippe „Weiß ich nicht“.'); return; } saveEmpty(it.ex, r2(fromU(num(v), unitOf(it.ex)))); closeModal(); rerenderCard(i); toast('Leergewicht gespeichert'); }
  if (e.target.id === 'dayform') { e.preventDefault(); submitDayForm(); }
  if (e.target.id === 'noteedit') { e.preventDefault(); editNote(e.target.dataset.id, $('#ne-body').value); closeModal(); toast('Notiz gespeichert'); safeRender(); notesSync(); }
  if (e.target.id === 'swapform') { e.preventDefault(); submitSwap(e.target); }
  if (e.target.id === 'addform') { e.preventDefault(); submitAdd(e.target); }
  if (e.target.id === 'edpick') { e.preventDefault(); withEd(() => submitEdPick(e.target)); }
  if (e.target.id === 'libform') { e.preventDefault(); submitLib(e.target); }
  if (e.target.id === 'mergeform') { e.preventDefault(); submitMerge(); }
  if (e.target.id === 'vaultform') { e.preventDefault(); saveVaultEntry(e.target); }
  if (e.target.id === 'sv-compose') { e.preventDefault(); svSubmit(); }
  if (e.target.id === 'chatform') { e.preventDefault(); chatSubmit(); }
  if (e.target.id === 'svsave-form') { e.preventDefault(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if ((t.id === 'av-file' || t.id === 'av-file2') && t.files[0]) setAvatar(t.files[0]);
  if (t.id === 'av-file-crew' && t.files[0]) setAvatar(t.files[0], true);
  if (t.id === 'stats-tgl') { setConsent('analytics', t.checked).then(ok => { if (!ok) t.checked = !t.checked; else toast(t.checked ? 'Danke fürs Mithelfen' : 'Statistik ausgeschaltet'); }); }
  if (t.id === 'fb-meta') FB.meta = t.checked;
  if (t.dataset.chg === 'ddl-plan' && DDL && DDL.plan) { DDL.plan.on = t.checked; ddDraw(); const l = document.querySelector('.ddl'); if (l && t.checked) l.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  if (t.dataset.chg === 'gk-plan' && GK) { GK.plan = t.checked; gkDraw(); }
  if (t.dataset.chg === 'vl-cmp') { let sel = vlPeople().slice(1).filter(p => p !== t.value); if (t.checked) sel.push(t.value); if (sel.length + 1 > VL_MAX) { t.checked = false; sel = sel.filter(p => p !== t.value); toast(`Höchstens ${VL_MAX} Personen gleichzeitig`); } LS.set('vl.cmp', sel); const n = $('#vl-n'); if (n) n.textContent = `${sel.length + 1} von ${VL_MAX} gewählt`; render(); }
  if (t.id === 'pz-share' || t.id === 'share-p') setSharePause(t.checked, t);
  if (t.id === 'inv-req') { const v = t.checked; sb.rpc('set_invite_required', { req: v }).then(r => { if (r.error) { toast('Speichern hat nicht geklappt.'); t.checked = !v; return; } ACCESS = { ...(ACCESS || {}), required: v }; LS.set('access', ACCESS); toast(v ? 'Neue Konten brauchen jetzt einen Code' : 'Einladung nicht mehr nötig'); render(); }); }
  if (t.id === 'share-plates') { savePlates(unitAll(), null, t.checked); toast(t.checked ? 'Deine Crew sieht deinen Scheibensatz' : 'Scheibensatz nur noch für dich'); render(); }
  if (t.id === 'share-w') { const v = t.checked; sb.from('profiles').update({ share_weight: v }).eq('id', cfg.me).then(r => { if (r.error) { toast('Speichern hat nicht geklappt.'); t.checked = !v; return; } if (PROFILES[cfg.me]) PROFILES[cfg.me].share_weight = v; LS.set('profiles', PROFILES); toast(v ? 'Deine Buddys sehen dein Körpergewicht' : 'Körpergewicht nur noch für dich'); }); }
  if ((t.id === 'sp-file' || t.id === 'sp-file2') && t.files[0]) openEditor(t.files[0]);
  if (t.dataset.f === 'w') { const go = () => { if (draft && draft.items[+t.dataset.i] && draft.items[+t.dataset.i].ex.type === 'bw' && propagateDown(+t.dataset.i, +t.dataset.j)) { saveDraft(); rerenderCard(+t.dataset.i); } }; if (view === 'bearbeiten' && edraft) withEd(go); else go(); }
  if (t.id === 'vn-file' && t.files[0]) {
    if (VAULT.photoUrl) URL.revokeObjectURL(VAULT.photoUrl);
    VAULT.picking = 0; VAULT.photo = t.files[0]; VAULT.photoUrl = URL.createObjectURL(t.files[0]);
    const box = t.closest('.pickphoto'); let img = box.querySelector('img');
    box.querySelectorAll('svg, b, span').forEach(n => n.remove());
    if (!img) { img = document.createElement('img'); img.alt = 'Gewähltes Foto'; box.prepend(img); }
    img.src = VAULT.photoUrl;
  }
});
let draftTimer;
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.onb) {
    const k = t.dataset.onb;
    if (k === 'email') { ONB.email = t.value; return; }
    if (k === 'vpin' || k === 'npin') {
      ONB.pin = t.value.replace(/\D/g, '').slice(0, 4); t.value = ONB.pin;
      document.querySelectorAll('.otpboxes .codebox').forEach((b, i) => { b.textContent = ONB.pin[i] ? '•' : ''; b.classList.toggle('cur', i === ONB.pin.length); });
      if (ONB.pin.length === 4) (k === 'vpin' ? onbVaultPin : onbNewPin)();
      return;
    }
    if (k === 'ok') { ONB.ok = t.checked; render(); return; }
    if (k === 'age') { ONB.age = t.checked; render(); return; }
    if (k === 'back') { ONB.back = t.checked; onbSave(); render(); return; }
    if (k === 'code') {
      ONB.code = t.value.replace(/\D/g, '').slice(0, 6); t.value = ONB.code;
      document.querySelectorAll('.otpboxes .codebox').forEach((b, i) => { b.textContent = ONB.code[i] || ''; b.classList.toggle('cur', i === ONB.code.length); });
      const btn = $('[data-act="onb-verify"]'); if (btn) btn.disabled = ONB.code.length !== 6;
      if (ONB.code.length === 6) actions['onb-verify']();
      return;
    }
    if (k === 'name') {
      ONB.name = t.value; onbSave();
      const okN = nameOk(ONB.name), btn = $('[data-act="onb-name"]'); if (btn) btn.disabled = !okN;
      const hint = t.closest('.onb-body').querySelector('p.small'); const bad = ONB.name.trim() && !okN;
      if (hint) { hint.className = 'small ' + (bad ? 'err' : 'muted'); hint.textContent = bad ? 'Nur Buchstaben und Zahlen, 2 bis 24 Zeichen, höchstens ein Leerzeichen.' : 'So sehen dich deine Buddys. Buchstaben und Zahlen, ein Leerzeichen ist erlaubt.'; }
      const avl = document.querySelector('.onb-av'); if (avl) avl.textContent = (ONB.name.trim()[0] || '?').toUpperCase();
      return;
    }
  }
  if (t.id === 'sp-size' && SPOT.ed) { SPOT.ed.textSize = +t.value; layoutEditor(); return; }
  if (t.id === 'wu-min' || t.id === 'wu-inc') { if (draft && draft.wu) { if (t.id === 'wu-inc') draft.wu.inc = t.value.slice(0, 5); else draft.wu.min = t.value.slice(0, 6); saveDraft(); } return; }
  if (view === 'bearbeiten' && edraft && (t.dataset.f || t.dataset.note != null)) { withEd(() => draftInput(t)); return; }
  if (t.id === 'pk-q' && PK) { PK.q = t.value; PK.sel = ''; renderPick(); return; }
  if (t.id === 'lf-name') { libSim(); lfCheck(); return; }
  if (t.closest && t.closest('#libform')) lfCheck();
  if (t.id === 'bud-q') { const c = t.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); BUD.q = c; if (c.length === 8) buddySearch(c); else if (BUD.found || BUD.msg) { BUD.found = null; BUD.msg = ''; budRefresh(); } return; }
  if (t.id === 'lib-q') { LIBV.q = t.value; const l = $('#lib-list'); if (l) l.innerHTML = libListHTML(); return; }
  if (t.id === 'me-q' && musEd) { musEd.q = t.value; musHits(); return; }
  if (t.id === 'sv-in') { if (SPOT.view && SPOT.view.compose === 'text') { t.style.height = ''; t.style.height = Math.min(t.scrollHeight, 132) + 'px'; } return; }
  if (t.id === 'chat-in' && CHAT.open) { (CHAT.draft = CHAT.draft || {})[CHAT.open] = t.value; return; }
  if (t.id === 'cn-q') { const v = t.value; chatNewSheet(v); const i = $('#cn-q'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } return; }
  if (draftInput(t)) return;
  if ((t.dataset.b === 'title' || t.dataset.b === 'short') && builder) {
    builder.work[builder.day][t.dataset.b] = t.dataset.b === 'short' ? t.value.toUpperCase().slice(0, 6) : t.value.trimStart();
    const was = builder.dirty[builder.day]; markDirty();
    if (was !== builder.dirty[builder.day]) { const id = t.id, pos = t.selectionStart; render(); const n = document.getElementById(id); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }
  } else if (t.name === 'type' && $('#libform')) {
    const u = $('#lf-unit'); if (u) u.textContent = fromLab(t.value);
  }
});
// Eingaben in Satzfeldern und Notizen des Trainings (oder des Bearbeiten-Entwurfs)
function draftInput(t) {
  if (t.dataset.f && draft) {
    const i = +t.dataset.i, j = +t.dataset.j;
    const set = draft.items[i].sets[j];
    set[t.dataset.f] = t.dataset.f === 'w' && draft.items[i].ex.type === 'kg' ? wStore(t.value, draft.items[i].ex) : t.value;
    if (t.dataset.f === 'w') {
      set.man = true;
      if (set.mk) { set.mk = ''; set.lab = ''; const lab = document.getElementById(`sl-${i}-${j}`); if (lab) lab.remove(); t.closest('.field').classList.remove('mk-up', 'mk-down', 'mk-deload'); }
      if (draft.items[i].ex.type === 'bw') { const f = document.getElementById(`wf-${i}-${j}`); if (f) { f.classList.toggle('plus', num(t.value) > 0 && !set.neg); f.classList.toggle('minus', num(t.value) > 0 && set.neg); } }
    }
    if (t.dataset.f === 'w' && j === 0) { const el = document.getElementById(`wu-${i}`); if (el) el.innerHTML = warmupLabel(draft.items[i]); }
    if (draft.edit) saveDraft(); else { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 300); }
    return true;
  }
  if (t.dataset.note != null && draft) {
    if (t.dataset.scope === 'crew') draft.items[+t.dataset.note].cnote = t.value; else draft.items[+t.dataset.note].note = t.value;
    if (draft.edit) saveDraft(); else { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 300); }
    return true;
  }
  return false;
}
document.addEventListener('pointerdown', ev => { if (view === 'spot' && ev.target.closest('#sp-stage')) edPointerDown(ev); else if (view === 'spots' && ev.target.closest('#sv')) svDown(ev); });
document.addEventListener('pointermove', ev => { if (view === 'spot') edPointerMove(ev); });
document.addEventListener('pointerup', ev => { if (view === 'spot') edPointerUp(ev); else if (view === 'spots') svUp(ev); });
document.addEventListener('pointercancel', ev => { if (view === 'spot') edPointerUp(ev); else if (view === 'spots' && SPOT.view) { SPOT.view.down = null; SPOT.view.paused = false; } });
window.addEventListener('resize', () => { if (view === 'spot') layoutEditor(); });
window.addEventListener('hashchange', () => { $('#modal').innerHTML = ''; render(); });
// 3.11.2: Einstellungen öffnen auch dann, wenn die Seite zwischen Antippen und Loslassen neu gezeichnet wird (iOS verwirft den Tipp sonst)
let GEAR_TAP = null;
document.addEventListener('pointerdown', e => { const a = e.target.closest && e.target.closest('a[href="#einstellungen"]'); GEAR_TAP = a ? { x: e.clientX, y: e.clientY, t: Date.now() } : null; }, true);
document.addEventListener('pointercancel', () => { GEAR_TAP = null; }, true);
document.addEventListener('pointerup', e => {
  const g = GEAR_TAP; GEAR_TAP = null; if (!g || Date.now() - g.t > 700 || Math.hypot(e.clientX - g.x, e.clientY - g.y) > 12) return;
  setTimeout(() => { if (view === 'einstellungen') return; if (location.hash !== '#einstellungen') location.hash = '#einstellungen'; else render(); }, 120);
}, true);

/* ---------- Tabs ----------
   Tab-Wechsel ersetzen den Verlaufseintrag, statt einen neuen anzulegen. So hat die Zurück-Geste von iOS zwischen den Tabs
   nichts zum Zurückblättern (vorher: kurz schwarzer Bildschirm). Dafür lässt sich zwischen den Tabs wischen: Der Inhalt
   folgt dem Finger, der nächste Tab schiebt sich herein. Kamera, Training, Spots und alles mit eigenen Wischgesten bleiben ausgenommen. */
const TABS = ['kamera', 'start', 'verlauf', 'plan', 'notizen', 'profil'];
const SWIPE_TABS = ['start', 'verlauf', 'plan', 'notizen', 'profil'];
let TAB_SLIDE = 0, SW = null;
function goTab(id, dir = 0) {
  const cur = location.hash.slice(1) || 'start';
  if (cur === id) { $('#app').scrollTo({ top: 0, behavior: 'smooth' }); return; }
  TAB_SLIDE = dir; location.replace('#' + id);
}
function swipeTab() {
  if (!SWIPE_TABS.includes(view) || (view === 'profil' && location.hash.includes(':'))) return null;
  if ($('#modal').innerHTML || $('.savebar') || $('.museditor')) return null;
  return view;
}
function hScroll(el) {
  for (let n = el; n && n.id !== 'app'; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 2) { const o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll') return true; }
  }
  return false;
}
function tabSlideIn() {
  const d = TAB_SLIDE; TAB_SLIDE = 0; if (!d) return;
  const m = $('#page main.view'); if (!m) return;
  try { RIM.flush(); } catch (e) {}   // Randlicht vor dem Verschieben/Ausblenden messen
  m.style.transition = 'none'; m.style.transform = `translateX(${d * innerWidth * .3}px)`; m.style.opacity = '0';
  m.getBoundingClientRect();
  m.style.transition = 'transform .26s cubic-bezier(.2,.8,.2,1), opacity .2s ease-out'; m.style.transform = ''; m.style.opacity = '';
  setTimeout(() => { m.style.transition = ''; }, 300);
}
document.addEventListener('click', e => {
  const a = e.target.closest('.tabbar a[href^="#"]'); if (!a) return;
  e.preventDefault();
  const id = a.getAttribute('href').slice(1), i = TABS.indexOf(view), j = TABS.indexOf(id);
  goTab(id, id !== 'kamera' && view !== 'kamera' && i >= 0 && j >= 0 ? Math.sign(j - i) : 0);
}, true);
document.addEventListener('touchstart', e => {
  SW = null; const tab = swipeTab(); if (!tab || e.touches.length !== 1) return;
  const t = e.target, x = e.touches[0].clientX;
  if (t.closest('input, textarea, select, .tabbar, .head, .zs.zoomed, [data-noswipe]') || hScroll(t) || x < 20 || x > innerWidth - 20) return;
  SW = { tab, x0: x, y0: e.touches[0].clientY, t0: Date.now(), dx: 0, lock: null, el: $('#page main.view') };
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!SW || !SW.el) return;
  const dx = e.touches[0].clientX - SW.x0, dy = e.touches[0].clientY - SW.y0;
  if (!SW.lock) {
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) SW.lock = 'x';
    else { if (Math.abs(dy) > 10) SW = null; return; }
  }
  e.preventDefault();
  const i = SWIPE_TABS.indexOf(SW.tab), has = dx < 0 ? i < SWIPE_TABS.length - 1 : i > 0;
  SW.dx = has ? dx : dx * .25;
  SW.el.style.transition = 'none'; SW.el.style.transform = `translateX(${SW.dx}px)`;
  SW.el.style.opacity = String(1 - Math.min(.35, Math.abs(SW.dx) / innerWidth * .5));
}, { passive: false });
function swipeEnd() {
  const s = SW; SW = null; if (!s || s.lock !== 'x' || !s.el) return;
  const i = SWIPE_TABS.indexOf(s.tab), dir = s.dx < 0 ? 1 : -1, next = SWIPE_TABS[i + dir];
  const v = Math.abs(s.dx) / Math.max(1, Date.now() - s.t0);
  const go = next && (Math.abs(s.dx) > innerWidth * .28 || (v > .45 && Math.abs(s.dx) > 40));
  s.el.style.transition = 'transform .17s ease-out, opacity .17s ease-out';
  if (!go) { s.el.style.transform = ''; s.el.style.opacity = ''; return; }
  s.el.style.transform = `translateX(${-dir * innerWidth}px)`; s.el.style.opacity = '0';
  setTimeout(() => goTab(next, dir), 160);
}
document.addEventListener('touchend', swipeEnd);
document.addEventListener('touchcancel', swipeEnd);

/* ---------- Start der App ---------- */
let hiddenAt = Date.now();
// Fragt bei GitHub nach einer neuen Version. Nicht während eines Trainings, damit nichts mitten im Satz neu lädt.
function checkUpdate() {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:' || (view === 'training' && draft) || SPOT.ed || SPOT.view) return;
  if (Date.now() - (checkUpdate.last || 0) < 60000) return;
  checkUpdate.last = Date.now();
  navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') stopCamera(); else if (view === 'kamera') startCamera();
  if (document.visibilityState === 'visible' && TIMER) tmrTick();
  if (document.visibilityState === 'visible' && view === 'training') restTick();
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); if (draft) saveDraft(); if ((VAULT.key || VAULT.photo) && Date.now() - VAULT.picking > 180000) { lockVault(); if (view.startsWith('vault')) location.hash = '#profil'; } return; }
  checkUpdate();
  const away = Date.now() - hiddenAt;
  if (cfg.me && cfg.url && away > 60000) sync({ overlay: away > 5 * 60000 && view !== 'training' });
});
window.addEventListener('online', () => { if (cfg.me && cfg.url) sync({ quiet: true }); });
setInterval(() => {
  if (view === 'training' && draft) { const c = $('#tp-count'); if (c) c.textContent = trainCountText(); }
  if (view === 'training' && draft && cfg.url && document.visibilityState === 'visible' && !syncing && Date.now() - (setInterval.last || 0) > 60000) { setInterval.last = Date.now(); sync({ quiet: true }); }
  // im Chat alle 15 Sekunden nach neuen Nachrichten schauen
  if (['chat', 'chats'].includes(view) && cfg.url && document.visibilityState === 'visible') chatSync();
}, 15000);
/* Tastatur: Eingabeleisten (Chat, Antwort auf Spot) sitzen über der Tastatur */
// Unterkante des sichtbaren Bereichs (über der Tastatur) in Koordinaten des Bildschirms. Die Leisten hängen sich
// mit „top“ daran, so sitzen sie unabhängig davon, wie iOS die Seite beim Öffnen der Tastatur verschiebt, darüber.
function kbOffset() {
  const vv = window.visualViewport; if (!vv) return;
  const root = document.documentElement, H = parseFloat(getComputedStyle(root).getPropertyValue('--H')) || window.innerHeight;
  const bottom = vv.offsetTop + vv.height, open = H - bottom > 120 && document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
  root.classList.toggle('kb', !!open);
  root.style.setProperty('--vvb', Math.round(bottom) + 'px');
  root.style.setProperty('--kbh', (open ? Math.round(H - bottom) : 0) + 'px');
  if (open && view === 'chat') { const app = $('#app'); app.scrollTop = app.scrollHeight; }
}
document.addEventListener('focusin', () => setTimeout(kbOffset, 50));
// 3.9: Erster Tipp ins Gewichtsfeld an einer Maschine mit Scheiben ohne Leergewicht öffnet die Abfrage (einmal je Übung und Sitzung)
document.addEventListener('focusin', e => {
  const t = e.target; if (!t || t.dataset.f !== 'w' || !draft || draft.edit || view !== 'training') return;
  const it = draft.items[+t.dataset.i]; if (!it || !usesEmpty(it.ex) || emptyOf(emptyKey(it.ex)) || EMPTY_ASKED.has(emptyKey(it.ex))) return;
  EMPTY_ASKED.add(emptyKey(it.ex)); t.blur(); emptySheet(+t.dataset.i);
});
document.addEventListener('focusout', () => setTimeout(kbOffset, 50));
if (window.visualViewport) { visualViewport.addEventListener('resize', kbOffset); visualViewport.addEventListener('scroll', kbOffset); }

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  setTimeout(checkUpdate, 3000);
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; if (draft) saveDraft(); location.reload(); } });
}

/* RIMLIGHT-START · Randlicht mit Schatten: Elemente einer Box strahlen in ihrer Farbe auf den 1-px-Rand */
const RIM = (() => {
  const GLASS = '.glass,.card,.hero-glass,.tabbar,.iconbtn,.seg,.sheet,.savebar,.trainbar,.rot,article.ex';
  const CI = [[255, 242, 0], [236, 0, 140], [0, 174, 239], [63, 209, 107], [255, 77, 61], [155, 123, 255], [255, 79, 181]];
  const LAM = 10, K = 5; let FLOOR = .1;
  const parse = c => { const m = c && c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const lumOf = c => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  const isCI = c => (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) < 20 || CI.some(k => Math.hypot(c.r - k[0], c.g - k[1], c.b - k[2]) < 45);
  const CACHE = new Map(); let DIRTYC = false, REG = new Set();
  try { for (const [k, v] of JSON.parse(localStorage.getItem('built.rim') || '[]')) CACHE.set(k, v); } catch (e) {}
  const saveCache = () => { if (!DIRTYC) return; DIRTYC = false; try { localStorage.setItem('built.rim', JSON.stringify([...CACHE].slice(-160))); } catch (e) {} };
  let CS = new Map(); const MC = document.createElement('canvas').getContext('2d');
  const cs = el => { let v = CS.get(el); if (!v) { v = getComputedStyle(el); CS.set(el, v); } return v; };
  // Graue Tönung: dezente neutrale Flächen (hell oder abdunkelnd) und weiße Glasverläufe ohne Glas-Klasse
  const NOTINT = '.shead,.tgl i,.check,.av,.bar,.daybar,.ld-track,.segs i,.sv-bars i,.photo,.cam-th,.sgrid a,.cs-mini,.cs-spot,.fi-th,.scan,.zstage,.rbub,.pf-ring,.tool,.shutter,.mlab,.dot,.vdot,.badge,.cm,img,svg,video,canvas,select,option,#bg,#bg *,.cm-ov,.cm-ov *,.sv-emo *,.sp-text';
  let TINT = new Set();
  const isTint = el => {
    if (el.matches(GLASS) || el.matches(NOTINT) || el.closest('.av,svg,.norim')) return false;
    const s = cs(el); if (s.display === 'none') return false;
    const bi = s.backgroundImage;
    if (bi !== 'none') return /^linear-gradient\(rgba\(255, 255, 255, 0?\.\d+\), rgba\(255, 255, 255, 0?\.\d+\)\)$/.test(bi.replace(/180deg, /, ''));
    const c = parse(s.backgroundColor); if (!c || c.a <= 0) return false;
    if ((Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) > 16) return false;
    const eff = lumOf(c) * c.a;
    return (c.a < 1 && Math.max(c.r, c.g, c.b) < 40) || (eff >= .015 && eff <= .14);
  };
  const glassSurf = () => ({ r: 0, g: 0, b: 0 });   // keine graue Tönung: Flächen schwarz, nur der Rand leuchtet
  // Fläche unter dem Element: eigene Farbe über den Farben der Eltern (Glas zählt als #090909)
  const surfOf = el => {
    if (el.matches(GLASS)) { const g = glassSurf(el); return `rgb(${g.r},${g.g},${g.b})`; }
    const layers = []; let x = el;
    while (x && x.nodeType === 1) {
      if (x !== el && x.matches(GLASS)) { layers.push({ ...glassSurf(x), a: 1 }); break; }
      if (TINT.has(x) || (!REG.has(x) && x.hasAttribute('data-tint'))) { x = x.parentElement; continue; }
      const c = parse(cs(x).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
      x = x.parentElement;
    }
    let r = 0, g = 0, b = 0;
    for (let i = layers.length - 1; i >= 0; i--) { const c = layers[i]; r = r * (1 - c.a) + c.r * c.a; g = g * (1 - c.a) + c.g * c.a; b = b * (1 - c.a) + c.b * c.a; }
    return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  };
  const isBox = el => {
    const s0 = cs(el), bg0 = parse(s0.backgroundColor);
    if (bg0 && bg0.a > .5 && lumOf(bg0) > .3) return false;   // helle, gefüllte Knöpfe behalten ihren Look
    if (el.matches('.cd.sel,.cd.today')) return false;   // Auswahl/heute im Kalender behalten ihren Rahmen; Sheets ohne äußeren Rand   // Auswahl und heute im Kalender behalten ihren Rahmen
    if (el.matches(GLASS)) return s0.display !== 'none';
    if (TINT.has(el)) {
      const q = el.getBoundingClientRect(), bc0 = parse(s0.borderTopColor), bw0 = parseFloat(s0.borderTopWidth) >= 1 && s0.borderTopStyle !== 'none';
      if (bw0 && bc0 && bc0.a > .5 && ((Math.max(bc0.r, bc0.g, bc0.b) - Math.min(bc0.r, bc0.g, bc0.b)) / 255 > .3 || lumOf(bc0) > .8)) return false;   // Markierung (Stufe, heute) bleibt
      return q.width >= 24 && q.height >= 24 && parseFloat(s0.borderTopLeftRadius) >= 6 && s0.borderTopStyle !== 'dashed';
    }
    if (el === document.activeElement || el.closest('.av,svg,.norim')) return false;
    const s = cs(el);
    for (const sd of ['Top', 'Right', 'Bottom', 'Left']) if (!(parseFloat(s['border' + sd + 'Width']) >= 1) || s['border' + sd + 'Style'] !== 'solid') return false;
    const bc = parse(s.borderTopColor); if (!bc || bc.a < .05) return false;
    if ((Math.max(bc.r, bc.g, bc.b) - Math.min(bc.r, bc.g, bc.b)) / 255 > .3 && bc.a > .5) return false;   // farbige Markierung (z. B. neue Stufe) bleibt sichtbar
    if (s.backgroundImage !== 'none') return false;
    const bg = parse(s.backgroundColor); if (bg && bg.a > .5 && lumOf(bg) > .3) return false;   // helle, gefüllte Knöpfe behalten ihren Look
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const q = el.getBoundingClientRect(); return q.width >= 16 && q.height >= 16;
  };
  // Je Element einmal pro Durchgang: eigene Lichtquellen und die Kette aus Deckkraft/Zuschnitt der Eltern
  let RAW = new Map(), CHAIN = new Map();
  const weigh = (c, w) => { const sat = (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / 255, lum = lumOf(c); w *= 0.3 + 1.3 * lum + 2 * sat; if (sat < .08 && lum < .8) w *= .35; return w; };
  const rawOf = el => {
    let v = RAW.get(el); if (v) return v; v = [];
    const add = (q, c, w, bg) => { if (!isCI(c)) return; v.push({ q, c, w: weigh(c, w), bg, area: q.width * q.height }); };
    const glow = el.hasAttribute('data-glow'), ex = !glow && el.closest('.av,img,.cm,.noglow');
    if (!ex) {
      const s = cs(el);
      for (const tn of el.childNodes) if (tn.nodeType === 3 && tn.textContent.trim()) { const c = parse(s.color); if (!c) break; const rg = document.createRange(); rg.selectNodeContents(tn); for (const q of rg.getClientRects()) if (q.width > 1) add(q, c, Math.sqrt(q.width * q.height * 0.6) * c.a); }
      const q = el.getBoundingClientRect();
      if (q.width >= 2 && q.height >= 2) {
        const bg = parse(s.backgroundColor);
        if (bg && bg.a > .5 && s.backgroundImage === 'none') add(q, bg, Math.sqrt(q.width * q.height) * bg.a, true);
        if (el.tagName === 'svg') { const c = parse(s.color); if (c) add(q, c, Math.sqrt(q.width * q.height) * .45 * c.a); }
      }
      if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|hidden|range|file)$/.test(el.type)) {
        const val = el.value || el.getAttribute('value') || '', ph = el.getAttribute('placeholder') || '', txt = val || ph;
        let c = parse(s.color);
        if (txt.trim() && c) {
          if (!val) c = { r: 255, g: 255, b: 255, a: .6 };   // Platzhalter strahlt gedämpft weiß
          const fs = parseFloat(s.fontSize) || 16, h = Math.min(q.height, fs * 1.1);
          MC.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; const w = Math.min(q.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), MC.measureText(txt).width);
          const x0 = s.textAlign === 'right' || s.textAlign === 'end' ? q.right - parseFloat(s.paddingRight) - w : q.left + parseFloat(s.paddingLeft), y0 = q.top + (q.height - h) / 2;
          if (w > 0) add({ left: x0, top: y0, right: x0 + w, bottom: y0 + h, width: w, height: h }, c, Math.sqrt(w * h * 0.6) * c.a * (val ? 1.4 : .4));
        }
      }
    }
    if (glow) {   // Flamme: Leuchtkern unten in der Mitte des Bildes
      const q = el.getBoundingClientRect(), c = parse(el.getAttribute('data-glow').replace(/^#(..)(..)(..)$/, (m, a, b, d) => `rgb(${parseInt(a, 16)},${parseInt(b, 16)},${parseInt(d, 16)})`));
      if (c && q.width > 2) { const w = q.width * .5, h = q.height * .4, x0 = q.left + (q.width - w) / 2, y0 = q.top + q.height * .5; add({ left: x0, top: y0, right: x0 + w, bottom: y0 + h, width: w, height: h }, c, Math.sqrt(w * h) * .55); }
    }
    RAW.set(el, v); return v;
  };
  const chainOf = el => {
    if (CHAIN.has(el)) return CHAIN.get(el);
    let v = null;
    const fx = el.closest('[data-rim-fx]');   // Element blendet gerade als Ganzes ein (Overlay): Licht am fertigen Zustand messen
    if (!el.checkVisibility || el.checkVisibility({ opacityProperty: !fx, visibilityProperty: true, contentVisibilityAuto: true })) {
      v = [];
      for (let x = el; x && x.nodeType === 1; x = x.parentElement) { const c = cs(x), op = x.hasAttribute('data-rim-fx') ? 1 : +c.opacity, clip = x !== el && c.overflow !== 'visible'; if (op < 1 || clip) v.push({ x, op, rc: clip ? x.getBoundingClientRect() : null }); }
    }
    CHAIN.set(el, v); return v;
  };
  const conic = box => {
    const R = box.getBoundingClientRect();
    const em = [];
    for (const el of [box, ...box.querySelectorAll('*')]) {
      const raw = rawOf(el); if (!raw.length) continue;
      const ch = chainOf(el); if (!ch) continue;
      let op = 1, l = -1e9, t = -1e9, r = 1e9, b = 1e9;
      for (const z of ch) { if (z.x !== box && !box.contains(z.x)) continue; op *= z.op; if (z.rc) { l = Math.max(l, z.rc.left); t = Math.max(t, z.rc.top); r = Math.min(r, z.rc.right); b = Math.min(b, z.rc.bottom); } }
      if (op < .05) continue;
      for (const e of raw) {
        if (e.bg && e.area >= R.width * R.height * .6) continue;
        const x0 = Math.max(l, e.q.left), y0 = Math.max(t, e.q.top), x1 = Math.min(r, e.q.right), y1 = Math.min(b, e.q.bottom);
        if (x1 - x0 < 1 || y1 - y0 < 1) continue;
        em.push({ x0, y0, x1, y1, c: e.c, w: e.w * op * Math.sqrt(((x1 - x0) * (y1 - y0)) / (e.q.width * e.q.height)) });
      }
    }
    // Wischbare Chip-Reihen: sanfte Lücke im Randlicht, wo die Reihe über den linken/rechten Rand der Box hinausläuft
    const gaps = [];
    for (const el of box.querySelectorAll('*')) {
      const s1 = cs(el); if (!/(auto|scroll|hidden)/.test(s1.overflowX) || !el.children.length) continue;
      const g = el.getBoundingClientRect(); let l = 1e9, r = -1e9, t = 1e9, b = -1e9;
      for (const c of el.children) { const q = c.getBoundingClientRect(); if (q.width < 1) continue; l = Math.min(l, q.left); r = Math.max(r, q.right); t = Math.min(t, q.top); b = Math.max(b, q.bottom); }
      if (b <= t) continue;
      if (r > g.right + 1 && Math.abs(g.right - R.right) < 24) gaps.push({ side: 1, t, b });
      if (l < g.left - 1 && Math.abs(g.left - R.left) < 24) gaps.push({ side: -1, t, b });
    }
    const rad0 = Math.min(parseFloat(cs(box).borderTopLeftRadius) || 0, R.width / 2, R.height / 2);
    // 3.9.3: Die Lücke steckt nicht mehr im Verlauf, sondern in einer Maske, die an der Reihe sitzt (scrollt mit, ohne neu zu rechnen)
    const s0 = box.scrollTop || 0; box._gaps = gaps.map(g => ({ side: g.side, t: g.t - R.top + s0, b: g.b - R.top + s0 }));
    const key = 'g|' + Math.round(R.width) + 'x' + Math.round(R.height) + 'r' + Math.round(rad0) + '|' + FLOOR + '|' + em.map(e => [Math.round(e.x0 - R.left), Math.round(e.y0 - R.top), Math.round(e.x1 - R.left), Math.round(e.y1 - R.top), e.c.r, e.c.g, e.c.b, Math.round(e.w * 10)].join(',')).join(';');
    const hit = CACHE.get(key); if (hit) { CACHE.delete(key); CACHE.set(key, hit); return hit; }
    const cx = R.left + R.width / 2, cy = R.top + R.height / 2;
    const rad = Math.min(parseFloat(cs(box).borderTopLeftRadius) || 0, R.width / 2, R.height / 2);
    const N = Math.max(48, Math.min(180, Math.round((R.width + R.height) / 2 / 2) * 2)), pts = [];
    for (let i = 0; i < N; i++) {
      const ang = i / N * 2 * Math.PI, dx = Math.sin(ang), dy = -Math.cos(ang);
      const tx = dx ? (R.width / 2) / Math.abs(dx) : 1e9, ty = dy ? (R.height / 2) / Math.abs(dy) : 1e9, tt = Math.min(tx, ty);
      let px = cx + dx * tt, py = cy + dy * tt;
      const kx = Math.max(R.left + rad, Math.min(R.right - rad, px)), ky = Math.max(R.top + rad, Math.min(R.bottom - rad, py));
      const nx = px - kx, ny = py - ky, nl = Math.hypot(nx, ny);
      if (nl > rad && rad > 0) { px = kx + nx / nl * rad; py = ky + ny / nl * rad; }
      let ox = 0, oy = 0;
      if (nl > 0.01 && rad > 0 && (Math.abs(px - kx) > .01 || Math.abs(py - ky) > .01)) { ox = px - kx; oy = py - ky; } else if (tx < ty) ox = Math.sign(dx); else oy = Math.sign(dy);
      const ol = Math.hypot(ox, oy) || 1; ox /= ol; oy /= ol;
      const base = Math.max(0, -0.7071 * ox - 0.7071 * oy), bI = 0.75 * Math.pow(base, 2.4);
      const qb = bI * bI; let r = 255 * qb, g = 255 * qb, bl = 255 * qb, I = bI, Q = qb;
      for (const e of em) {
        const ex = Math.max(e.x0, Math.min(e.x1, px)), ey = Math.max(e.y0, Math.min(e.y1, py)), d = Math.hypot(px - ex, py - ey);
        const f = e.w / K / (1 + (d / LAM) ** 2), q2 = f * f; r += e.c.r * q2; g += e.c.g * q2; bl += e.c.b * q2; Q += q2; I += f;
      }
      let a = Math.max(FLOOR, Math.pow(1 - Math.exp(-I * 0.9), 2.4)); const s = Q > 0 ? 1 / Q : 0;
      if (!(Q > 1e-9)) { r = g = bl = 255; } const k2 = Q > 1e-9 ? s : 1;
      pts.push(`rgba(${Math.round(Math.min(255, r * k2))},${Math.round(Math.min(255, g * k2))},${Math.round(Math.min(255, bl * k2))},${a.toFixed(2)}) ${(i / N * 360).toFixed(1)}deg`);
    }
    pts.push(pts[0].replace(/ [\d.]+deg$/, ' 360deg'));
    const res = `conic-gradient(${pts.join(',')})`;
    CACHE.set(key, res); if (CACHE.size > 1500) CACHE.delete(CACHE.keys().next().value); DIRTYC = true;
    return res;
  };
  // 3.9.3: Maske für die Lücke an wischbaren Chip-Reihen. Je Seite ein Streifen in Ringbreite (1 px), darin ein senkrechter Verlauf:
  // über Chip-Höhe + 12 px ganz offen, dann ~44 px weich (Smoothstep). Position in Inhalts-Koordinaten minus --sy, so wandert sie beim Scrollen mit.
  const gapMask = box => {
    const gs = box._gaps || []; if (!gs.length) return '';
    const strip = side => {
      const own = gs.filter(g => g.side === side); if (!own.length) return 'linear-gradient(#000 0 0)';
      const at = v => `calc(${v.toFixed(1)}px - var(--sy, 0px))`, st = [];
      own.sort((a, b) => a.t - b.t).forEach(g => {
        const o0 = g.t - 12, o1 = g.b + 12, F = [[1, 0], [.844, 11], [.5, 22], [.156, 33]];
        F.forEach(([a, d]) => st.push(`rgba(0,0,0,${a}) ${at(o0 - 44 + d)}`)); st.push(`transparent ${at(o0)}`, `transparent ${at(o1)}`);
        F.slice().reverse().forEach(([a, d]) => st.push(`rgba(0,0,0,${a}) ${at(o1 + 44 - d)}`));
      });
      return `linear-gradient(#000 ${st[0].replace(/^\S+ /, '')}, ${st.join(', ')}, #000 ${st[st.length - 1].replace(/^\S+ /, '')})`;
    };
    return `linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0) 1px 0 / calc(100% - 2px) 100% no-repeat border-box, ${strip(-1)} 0 0 / 1px 100% no-repeat border-box, ${strip(1)} 100% 0 / 1px 100% no-repeat border-box`;
  };
  const setGap = b => { const m = gapMask(b); if (m) { b.style.setProperty('--gm', m); b.setAttribute('data-rim-gap', ''); } else { b.style.removeProperty('--gm'); b.removeAttribute('data-rim-gap'); } };
  const ATTRS = ['data-rim', 'data-tint', 'data-rim-g', 'data-rim-rel', 'data-rim-in'];
  // Aktualisiert nur die Boxen, die von einer Änderung betroffen sind; geänderte Ränder blenden weich über
  const update = (roots, anim = true) => {
    CS = new Map(); REG = new Set(); RAW = new Map(); CHAIN = new Map();
    for (const r of roots) { if (!r || r.nodeType !== 1 || !r.isConnected || (PRE && PRE.contains(r) && !PREWARM)) continue; REG.add(r); for (const el of r.querySelectorAll('*')) REG.add(el); }
    if (!REG.size) return 0;
    const old = new Map();
    for (const el of REG) { if (el.hasAttribute('data-rim')) old.set(el, el.style.getPropertyValue('--rg')); for (const k of ATTRS) el.removeAttribute(k); }
    TINT = new Set([...REG].filter(isTint));
    const boxes = [...REG].filter(isBox);
    // Boxen außerhalb, die eine geänderte Stelle enthalten: Licht dringt nach außen
    const outer = new Set();
    for (const r of roots) { let x = r && r.parentElement; while (x && x !== document.body) { if (!REG.has(x) && x.hasAttribute('data-rim')) outer.add(x); x = x.parentElement; } }
    const out = boxes.map(b => { const s = cs(b); const bd = ['Top', 'Right', 'Bottom', 'Left'].every(sd => parseFloat(s['border' + sd + 'Width']) >= 1 && s['border' + sd + 'Style'] === 'solid'); return [b, surfOf(b), conic(b), bd, cs(b).position === 'static', b.matches(GLASS)]; });
    const outO = [...outer].map(b => [b, conic(b)]); const cntN = {};
    const swap = NAV && roots.some(r => r && r.id === 'page');   // Seitenwechsel (nicht: Neuaufbau derselben Seite, z. B. Neuigkeit ausklappen): langsame Überblendung
    if (roots.some(r => r && (r.id === 'page' || r.contains && r.contains(document.getElementById('page'))))) NAV = false;
    if (swap) SWAPT = performance.now();
    const slow = swap || (anim && performance.now() - SWAPT < 1200);   // Nachladen direkt nach dem Wechsel (z. B. Feed) bleibt langsam
    const now = performance.now();
    // Überblendung starten; läuft schon eine (auch auf einem gerade ersetzten Element), wird sie fortgesetzt statt neu gestartet
    const set = (b, g, prev) => {
      const run = b._rimF && b._rimF.t + b._rimF.d > now ? b._rimF : (prev && typeof prev === 'object' && prev.f && prev.f.t + prev.f.d > now ? prev.f : null);
      const pg = prev && typeof prev === 'object' ? prev.g : prev;
      if (run) start(b, run.g0, run.t, run.d);   // auch bei laufender Überblendung neu ansetzen (das Messen baut das Pseudo-Element neu auf) – mit negativer Verzögerung an der gleichen Stelle weiter
      else if (anim && pg && pg !== g) start(b, pg, now, slow ? 1000 : 180);
      b.style.setProperty('--rg', g);
    };
    const start = (b, g0, t, d) => {
      b._rimF = { g0, t, d }; b.style.setProperty('--rg0', g0); b.style.setProperty('--rimd', d + 'ms'); b.style.setProperty('--rimdl', -(now - t) + 'ms');
      b.setAttribute('data-rimx', b.getAttribute('data-rimx') === 'a' ? 'b' : 'a'); clearTimeout(b._rimT); b._rimT = setTimeout(() => { b.removeAttribute('data-rimx'); b._rimF = null; }, t + d - now + 40);
    };
    for (const [b, s, g, bd, st, gl] of out) {
      // Seitenwechsel: neue Elemente nur über eindeutige Merkmale (Knopf-Aktion, Link, Bezeichnung) zuordnen, alles andere blendet von der Grundlinie ein
      let prev = old.has(b) ? old.get(b) : (swap ? null : OLDK.get(NEWK.get(b)));
      if (prev == null && NEWK.has(b)) { const k = semKey(b); if (!swap || k.split('|').slice(2).some(Boolean)) { cntN[k] = (cntN[k] || 0) + 1; prev = OLDS.get(k + '#' + cntN[k]); } if (prev == null) prev = FADE0; }   // neu: von der feinen Grundlinie einblenden
      if (b.closest('[data-rim-fx]') && !(b._rimF && b._rimF.t + b._rimF.d > now)) prev = null;   // blendet mit dem Overlay ein
      set(b, g, prev); setGap(b); b.style.setProperty('--rs', s); b.setAttribute('data-rim', bd ? '' : 'b');
      if (/^(INPUT|TEXTAREA|SELECT|IMG)$/.test(b.tagName)) { b.setAttribute('data-rim-in', ''); continue; }   // Eingabefelder können keinen Ring als Pseudo-Element tragen
      if (gl) b.setAttribute('data-rim-g', ''); if (st) b.setAttribute('data-rim-rel', '');
    }
    for (const [b, g] of outO) set(b, g, b.style.getPropertyValue('--rg'));
    for (const el of TINT) el.setAttribute('data-tint', '');
    CS = new Map(); TINT = new Set(); REG = new Set(); RAW = new Map(); CHAIN = new Map();
    clearTimeout(SAVE); SAVE = setTimeout(saveCache, 1500);
    return out.length + outO.length;
  };
  let SAVE = 0, PRE = null, PREWARM = false, SWAPT = -1e9, NAV = false;
  const run = (root = document.body) => update([root], false);
  // Unsichtbar vorberechnen: Seiten werden außerhalb des Bildschirms aufgebaut, die Ränder landen im Speicher
  const prewarm = (pages, width) => {
    if (!pages.length) return;
    if (!PRE) { PRE = document.createElement('div'); PRE.setAttribute('aria-hidden', 'true'); PRE.style.cssText = `position:fixed;left:0;top:0;width:${width}px;transform:translateX(-300vw);pointer-events:none;contain:layout paint`; document.body.appendChild(PRE); }
    const [html, ...rest] = pages;
    try { PREWARM = true; PRE.innerHTML = `<div class="page">${html}</div>`; update([PRE], false); } catch (e) {} finally { PREWARM = false; PRE.innerHTML = ''; }
    (window.requestIdleCallback || (f => setTimeout(f, 60)))(() => prewarm(rest, width));
  };
  // Beim Neuaufbau einer Seite: alte Ränder über die Position im Baum den neuen Elementen zuordnen
  const pathOf = (el, top) => { let p = ''; for (let x = el; x && x !== top.parentNode; x = x.parentElement) { let i = 0, y = x; while ((y = y.previousElementSibling)) i++; p = x.tagName + '.' + (x.getAttribute('class') || '') + ':' + i + '/' + p; } return p; };
  let OLDK = new Map(), NEWK = new Map(), OLDS = new Map(), NEWS = new Map();
  // Elemente, die auf beiden Seiten vorkommen (Tab-Leiste, Knöpfe oben), über Merkmale wiederfinden
  const semKey = el => [el.tagName, el.getAttribute('class') || '', el.id, el.getAttribute('href') || '', el.getAttribute('data-act') || '', el.getAttribute('data-v') || '', el.getAttribute('aria-label') || ''].join('|');
  const FADE0 = 'linear-gradient(rgba(255,255,255,.1),rgba(255,255,255,.1))';
  const onMut = recs => {
    const roots = new Set(); OLDK = new Map(); NEWK = new Map(); OLDS = new Map(); NEWS = new Map(); const cntO = {}, cntN = {};
    recs.forEach((r, ri) => {
      if (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].length && [...r.addedNodes, ...r.removedNodes].every(n => n.nodeType === 1 && n.hasAttribute('data-rim-skip'))) return;
      const t = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (!t || (PRE && PRE.contains(t))) return;
      roots.add(t);
      if (r.type !== 'childList') return;
      [...r.removedNodes].filter(n => n.nodeType === 1).forEach((n, i) => { for (const el of [n, ...n.querySelectorAll('[data-rim]')]) if (el.hasAttribute('data-rim')) { const g = { g: el.style.getPropertyValue('--rg'), f: el._rimF }, k = semKey(el); OLDK.set(ri + '#' + i + '#' + pathOf(el, n), g); cntO[k] = (cntO[k] || 0) + 1; OLDS.set(k + '#' + cntO[k], g); } });
      [...r.addedNodes].filter(n => n.nodeType === 1).forEach((n, i) => { for (const el of [n, ...n.querySelectorAll('*')]) NEWK.set(el, ri + '#' + i + '#' + pathOf(el, n)); });
    });
    // nur die äußersten geänderten Stellen
    const list = [...roots].filter(x => ![...roots].some(y => y !== x && y.contains(x)));
    if (list.length) update(list);
    OLDK = new Map(); NEWK = new Map(); OLDS = new Map();
  };
  const soon = e => { const t = e && e.target && e.target.nodeType === 1 ? e.target : null; if (e && e.animationName && /^rim/.test(e.animationName)) return; if (e && e.type === 'transitionend' && t && t.matches && t.matches('main.view')) return; if (e && e.animationName && /^ovl/.test(e.animationName)) return; /* Hereingleiten der Seite ändert kein Licht */ update([t && t !== window && t.closest ? (t.closest('[data-rim]') || t) : document.body]); };
  const start = () => {
    MO = new MutationObserver(onMut); MO.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-pressed', 'aria-expanded', 'hidden', 'open', 'disabled', 'src'] });
    let rz = 0; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => run(), 150); });
    for (const ev of ['focusin', 'focusout', 'change', 'transitionend', 'animationend']) addEventListener(ev, soon);
    // 3.9: Nach dem Wischen einer Chip-Reihe die Lücke im Randlicht neu rechnen (links öffnet sie sich erst nach dem Wischen)
    // Randlicht in scrollenden Boxen (Sheets, Overlays …): Ring bleibt am sichtbaren Rand statt mitzuscrollen
    addEventListener('scroll', e => { const t = e.target; if (!t || t.nodeType !== 1 || !t.hasAttribute('data-rim')) return; t.setAttribute('data-rim-sc', ''); t.style.setProperty('--sy', t.scrollTop + 'px'); t.style.setProperty('--sx', t.scrollLeft + 'px'); }, { capture: true, passive: true });
    // 3.9.3: Scrollt ein Bereich innerhalb einer Box mit Lücke, die Lücke danach einmal neu messen (scrollt die Box selbst, reicht --sy)
    let vy = 0; addEventListener('scroll', e => { const t = e.target; if (!t || t.nodeType !== 1 || t.scrollHeight <= t.clientHeight + 1 || t.hasAttribute('data-rim')) return; const b = t.closest('[data-rim-gap]'); if (!b) return; clearTimeout(vy); vy = setTimeout(() => update([b], false), 120); }, { capture: true, passive: true });
    let sx = 0; addEventListener('scroll', e => { const t = e.target; if (!t || t.nodeType !== 1 || t.scrollWidth <= t.clientWidth + 1) return; clearTimeout(sx); sx = setTimeout(() => { const b = t.closest(GLASS); if (b) update([b]); }, 140); }, { capture: true, passive: true });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => run());
    run();
  };
  // Offene Änderungen sofort verarbeiten – z. B. bevor die Seite zum Hereingleiten unsichtbar und verschoben wird, damit das Licht am fertigen Zustand gemessen wird
  let MO = null;
  const flush = () => { if (MO) { const r = MO.takeRecords(); if (r.length) onMut(r); } };
  return { run, update, soon, start, prewarm, flush, set floor(v) { FLOOR = v; }, set nav(v) { NAV = NAV || v; } };
})();
/* RIMLIGHT-END */

try { draft = normalizeDraft(draft); } catch (e) { draft = null; }
if (location.hash === '#spot' || location.hash === '#spots') location.hash = '#start';
if (cfg.me) loadChat();
render();
RIM.start();
// Ränder der Hauptseiten beim Start im Hintergrund vorberechnen
const rimPages = () => [
  `<header class="head"><div class="brand built">BUILT</div>${spotRing() || flameCap()}${chatBtn()}${bellBtn()}${gearBtn()}</header><main class="view">${viewStart()}</main>` + tabbar('start'),
  head('Verlauf') + `<main class="view">${viewVerlauf()}</main>` + tabbar('verlauf'),
  head('Buddies') + `<main class="view">${viewBuddies()}</main>` + tabbar('buddies'),
  `<header class="head"><div class="brand"></div>${gearBtn()}</header><main class="view">${viewProfile(cfg.me)}</main>` + tabbar('profil'),
  subhead('start') + `<main class="view nobar">${viewSettings()}</main>`,
];
setTimeout(() => { try { if (cfg.me && $('#page')) RIM.prewarm(rimPages(), $('#page').clientWidth); } catch (e) {} }, 900);
loadSpots().then(() => { if (cfg.me && ['start', 'kamera', 'profil', 'spot-bild'].includes(view)) render(); if (cfg.me && cfg.url && !syncing) spotSync(); });
if (cfg.me && cfg.url) sync({ overlay: true }).then(r => { if (r && r.ok) ageGate(); });
