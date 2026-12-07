// Textes des e-mails envoyés aux inscrits (confirmation de l'adresse, bienvenue), dans la langue de l'inscription.
'use strict';
const SIGN = '73 — ON6DP\nSWISSLOG Web';
const T = {
  fr: {
    confirmSubj: (c) => `SWISSLOG Web : confirmez votre inscription (${c})`,
    confirm: (o) => `Bonjour ${o.name},

Merci pour votre inscription à SWISSLOG Web avec l’indicatif ${o.call} !

Pour confirmer votre adresse e-mail, cliquez sur ce lien (valable 48 heures) :
${o.link}

Ensuite, ${o.approval ? 'votre demande est transmise à l’administrateur. Vous recevrez un e-mail de bienvenue dès que votre compte sera actif.' : 'votre compte est aussitôt actif : vous recevrez un e-mail de bienvenue.'}

En attendant, vous pouvez découvrir le guide de l’utilisateur :
${o.guide}

Si vous n’êtes pas à l’origine de cette demande, ignorez simplement cet e-mail : rien ne sera créé.

${SIGN}`,
    welcomeSubj: (c) => `Bienvenue sur SWISSLOG Web, ${c} !`,
    welcome: (o) => `Bonjour ${o.name},

Bienvenue sur SWISSLOG Web ! Votre compte ${o.call} est actif.

SWISSLOG Web reprend les menus, les fenêtres et l’ergonomie de SWISSLOG 5 pour Windows, mais il fonctionne dans votre navigateur : votre carnet est gardé sur le serveur, et vous y accédez depuis votre PC, une tablette ou un téléphone. Votre carnet est séparé de celui des autres utilisateurs.

▶ Se connecter : ${o.base}
   Indicatif : ${o.call} — mot de passe : ${o.byAdmin ? 'celui que l’administrateur vous a communiqué' : 'celui choisi à l’inscription'}.
   Cochez « Rester connecté 30 jours » pour ne plus devoir le retaper sur cet appareil.

▶ Le guide de l’utilisateur, en français : ${o.guide}
   (aussi dans le programme : menu Aide › Guide de l’utilisateur)

POUR BIEN DÉMARRER
1. Importez votre log : Fichier › Importation QSO’s › Fichier ADIF (un export de Swisslog ou de n’importe quel autre logiciel). Les QSO déjà présents ne sont pas réimportés.
2. Votre station : onglet « Mon QTH » de la fenêtre Ajout de QSOs (indicatif, locator, lieu de station LoTW…).
3. Votre transceiver, branché en USB sur le PC (Chrome ou Edge) : Options › Interface Transceiver.
4. WSJT-X, JTDX, MSHV, JS8Call : Options › Interface Modes Numériques › WSJT-X… Réglages UDP — chaque QSO terminé arrive tout seul dans le carnet.
5. Les QSL électroniques : Outils › Synchronisation LOTW, Outils › Synchronisation eQSL, et Options › Carnets de trafic en ligne pour Club Log, QRZ, HamQTH…
6. Vous utilisez aussi Swisslog sur votre PC ? Fichier › Synchroniser avec Swisslog (PC) garde les deux carnets à jour, dans les deux sens.

Votre carnet vous appartient : Fichier › Sauvegarde vous permet à tout moment d’en télécharger une copie complète.

Une question, une idée, un problème ? Répondez simplement à cet e-mail.

Bon trafic !
${SIGN}`,
  },
  en: {
    confirmSubj: (c) => `SWISSLOG Web: confirm your registration (${c})`,
    confirm: (o) => `Hello ${o.name},

Thank you for registering on SWISSLOG Web with the callsign ${o.call}!

To confirm your e-mail address, open this link (valid for 48 hours):
${o.link}

Then ${o.approval ? 'your request goes to the administrator. You will receive a welcome e-mail as soon as your account is active.' : 'your account is active straight away: you will receive a welcome e-mail.'}

Meanwhile, you can have a look at the user guide:
${o.guide}

If you did not request this, simply ignore this e-mail: nothing will be created.

${SIGN}`,
    welcomeSubj: (c) => `Welcome to SWISSLOG Web, ${c}!`,
    welcome: (o) => `Hello ${o.name},

Welcome to SWISSLOG Web! Your account ${o.call} is active.

SWISSLOG Web brings the menus, windows and look and feel of SWISSLOG 5 for Windows to your web browser: your log is kept on the server and you reach it from your PC, a tablet or a phone. Your log is separate from the other users’ logs.

▶ Log in: ${o.base}
   Callsign: ${o.call} — password: ${o.byAdmin ? 'the one the administrator gave you' : 'the one you chose when registering'}.
   Tick “Stay logged in for 30 days” so you don’t have to type it again on that device.

▶ The user guide, in English: ${o.guide}
   (also in the program: Help › User guide)

GETTING STARTED
1. Import your log: File › Import QSOs … › ADIF file (an export from Swisslog or any other logger). QSOs already in the log are not imported twice.
2. Your station: “My QTH” tab of the Add QSOs window (callsign, locator, LoTW station location…).
3. Your transceiver, connected by USB to the PC (Chrome or Edge): Options › Transceiver interface.
4. WSJT-X, JTDX, MSHV, JS8Call: Options › Digital modes interface › WSJT-X… UDP settings — every finished QSO lands in the log by itself.
5. Electronic QSLs: Tools › LOTW synchronization, Tools › eQSL synchronization, and Options › Online logbooks for Club Log, QRZ, HamQTH…
6. Also using Swisslog on your PC? File › Synchronize with Swisslog (PC) keeps both logs up to date, both ways.

Your log is yours: File › Backup lets you download a full copy at any time.

A question, an idea, a problem? Just reply to this e-mail.

Good DX!
${SIGN}`,
  },
  de: {
    confirmSubj: (c) => `SWISSLOG Web: Bestätigen Sie Ihre Anmeldung (${c})`,
    confirm: (o) => `Hallo ${o.name},

vielen Dank für Ihre Anmeldung bei SWISSLOG Web mit dem Rufzeichen ${o.call}!

Bitte bestätigen Sie Ihre E-Mail-Adresse über diesen Link (48 Stunden gültig):
${o.link}

Danach ${o.approval ? 'geht Ihre Anfrage an den Administrator. Sobald Ihr Konto aktiv ist, erhalten Sie eine Willkommens-E-Mail.' : 'ist Ihr Konto sofort aktiv: Sie erhalten eine Willkommens-E-Mail.'}

In der Zwischenzeit können Sie das Benutzerhandbuch ansehen:
${o.guide}

Wenn Sie sich nicht angemeldet haben, ignorieren Sie diese E-Mail einfach: es wird nichts angelegt.

${SIGN}`,
    welcomeSubj: (c) => `Willkommen bei SWISSLOG Web, ${c}!`,
    welcome: (o) => `Hallo ${o.name},

willkommen bei SWISSLOG Web! Ihr Konto ${o.call} ist aktiv.

SWISSLOG Web übernimmt Menüs, Fenster und Bedienung von SWISSLOG 5 für Windows, läuft aber im Browser: Ihr Log liegt auf dem Server, und Sie erreichen es vom PC, Tablet oder Telefon aus. Ihr Log ist von den Logs der anderen Benutzer getrennt.

▶ Anmelden: ${o.base}
   Rufzeichen: ${o.call} — Passwort: ${o.byAdmin ? 'das Ihnen vom Administrator mitgeteilte' : 'das bei der Anmeldung gewählte'}.
   Mit „30 Tage angemeldet bleiben“ müssen Sie es auf diesem Gerät nicht mehr eingeben.

▶ Das Benutzerhandbuch, auf Deutsch: ${o.guide}
   (auch im Programm: Hilfe › Benutzerhandbuch)

DIE ERSTEN SCHRITTE
1. Log importieren: Datei › QSOs importieren … › ADIF-Datei (Export aus Swisslog oder einem anderen Logprogramm). Vorhandene QSOs werden nicht doppelt importiert.
2. Ihre Station: Reiter „Mein QTH“ im Fenster QSOs hinzufügen (Rufzeichen, Locator, LoTW-Standort…).
3. Ihr Transceiver, per USB am PC (Chrome oder Edge): Optionen › Transceiver-Schnittstelle.
4. WSJT-X, JTDX, MSHV, JS8Call: Optionen › Schnittstelle digitale Betriebsarten › WSJT-X… UDP-Einstellungen — jedes fertige QSO landet von selbst im Log.
5. Elektronische QSL: Werkzeuge › LOTW-Synchronisierung, Werkzeuge › eQSL-Synchronisierung und Optionen › Online-Logbücher für Club Log, QRZ, HamQTH…
6. Sie benutzen auch Swisslog auf dem PC? Datei › Mit Swisslog (PC) synchronisieren hält beide Logs in beide Richtungen aktuell.

Ihr Log gehört Ihnen: mit Datei › Datensicherung können Sie jederzeit eine vollständige Kopie herunterladen.

Eine Frage, eine Idee, ein Problem? Antworten Sie einfach auf diese E-Mail.

Viel Spaß und gute Verbindungen!
${SIGN}`,
  },
  es: {
    confirmSubj: (c) => `SWISSLOG Web: confirme su inscripción (${c})`,
    confirm: (o) => `Hola ${o.name}:

¡Gracias por inscribirse en SWISSLOG Web con el indicativo ${o.call}!

Para confirmar su dirección de correo, abra este enlace (válido 48 horas):
${o.link}

Después, ${o.approval ? 'su solicitud pasa al administrador. Recibirá un correo de bienvenida en cuanto su cuenta esté activa.' : 'su cuenta queda activa enseguida: recibirá un correo de bienvenida.'}

Mientras tanto, puede consultar la guía del usuario:
${o.guide}

Si usted no ha hecho esta solicitud, ignore este correo: no se creará nada.

${SIGN}`,
    welcomeSubj: (c) => `¡Bienvenido a SWISSLOG Web, ${c}!`,
    welcome: (o) => `Hola ${o.name}:

¡Bienvenido a SWISSLOG Web! Su cuenta ${o.call} está activa.

SWISSLOG Web recoge los menús, las ventanas y el manejo de SWISSLOG 5 para Windows, pero funciona en el navegador: su libro de guardia está en el servidor y puede consultarlo desde el PC, una tableta o un teléfono. Su libro está separado de los de los demás usuarios.

▶ Conectarse: ${o.base}
   Indicativo: ${o.call} — contraseña: ${o.byAdmin ? 'la que le ha comunicado el administrador' : 'la elegida al inscribirse'}.
   Marque «Mantener la sesión 30 días» para no tener que volver a escribirla en ese aparato.

▶ La guía del usuario, en español: ${o.guide}
   (también en el programa: Ayuda › Guía del usuario)

PARA EMPEZAR
1. Importe su libro: Archivo › Importar QSOs … › Archivo ADIF (una exportación de Swisslog o de cualquier otro programa). Los QSO que ya están no se importan dos veces.
2. Su estación: pestaña «Mi QTH» de la ventana Añadir QSOs (indicativo, locator, ubicación de estación LoTW…).
3. Su transceptor, conectado por USB al PC (Chrome o Edge): Opciones › Interfaz transceptor.
4. WSJT-X, JTDX, MSHV, JS8Call: Opciones › Interfaz modos digitales › WSJT-X… ajustes UDP — cada QSO terminado llega solo al libro.
5. Las QSL electrónicas: Herramientas › Sincronización LOTW, Herramientas › Sincronización eQSL, y Opciones › Libros de guardia en línea para Club Log, QRZ, HamQTH…
6. ¿Usa también Swisslog en su PC? Archivo › Sincronizar con Swisslog (PC) mantiene los dos libros al día, en ambos sentidos.

Su libro es suyo: Archivo › Copia de seguridad le permite descargar en cualquier momento una copia completa.

¿Una pregunta, una idea, un problema? Responda simplemente a este correo.

¡Buenos DX!
${SIGN}`,
  },
  it: {
    confirmSubj: (c) => `SWISSLOG Web: confermi la sua iscrizione (${c})`,
    confirm: (o) => `Buongiorno ${o.name},

grazie per l’iscrizione a SWISSLOG Web con il nominativo ${o.call}!

Per confermare il suo indirizzo e-mail, apra questo link (valido 48 ore):
${o.link}

Poi ${o.approval ? 'la richiesta passa all’amministratore. Riceverà un’e-mail di benvenuto appena il suo account sarà attivo.' : 'il suo account è subito attivo: riceverà un’e-mail di benvenuto.'}

Nel frattempo può consultare la guida dell’utente:
${o.guide}

Se non ha fatto lei questa richiesta, ignori semplicemente questa e-mail: non verrà creato nulla.

${SIGN}`,
    welcomeSubj: (c) => `Benvenuto su SWISSLOG Web, ${c}!`,
    welcome: (o) => `Buongiorno ${o.name},

benvenuto su SWISSLOG Web! Il suo account ${o.call} è attivo.

SWISSLOG Web riprende i menu, le finestre e l’uso di SWISSLOG 5 per Windows, ma funziona nel browser: il registro è sul server e lo raggiunge dal PC, da un tablet o da un telefono. Il suo registro è separato da quelli degli altri utenti.

▶ Accedere: ${o.base}
   Nominativo: ${o.call} — password: ${o.byAdmin ? 'quella comunicata dall’amministratore' : 'quella scelta all’iscrizione'}.
   Selezioni «Resta connesso 30 giorni» per non doverla più digitare su quel dispositivo.

▶ La guida dell’utente, in italiano: ${o.guide}
   (anche nel programma: Aiuto › Guida dell’utente)

PER INIZIARE
1. Importi il suo log: File › Importa QSO … › File ADIF (un’esportazione da Swisslog o da qualsiasi altro programma). I QSO già presenti non vengono importati due volte.
2. La sua stazione: scheda «Il mio QTH» della finestra Aggiungi QSO (nominativo, locator, posizione stazione LoTW…).
3. Il ricetrasmettitore, collegato in USB al PC (Chrome o Edge): Opzioni › Interfaccia ricetrasmettitore.
4. WSJT-X, JTDX, MSHV, JS8Call: Opzioni › Interfaccia modi digitali › WSJT-X… impostazioni UDP — ogni QSO concluso arriva da solo nel registro.
5. Le QSL elettroniche: Strumenti › Sincronizzazione LOTW, Strumenti › Sincronizzazione eQSL, e Opzioni › Registri online per Club Log, QRZ, HamQTH…
6. Usa anche Swisslog sul PC? File › Sincronizza con Swisslog (PC) tiene aggiornati i due registri, nei due sensi.

Il registro è suo: File › Backup le permette in ogni momento di scaricarne una copia completa.

Una domanda, un’idea, un problema? Risponda semplicemente a questa e-mail.

Buoni DX!
${SIGN}`,
  },
  pt: {
    confirmSubj: (c) => `SWISSLOG Web: confirme a sua inscrição (${c})`,
    confirm: (o) => `Olá ${o.name},

Obrigado pela sua inscrição no SWISSLOG Web com o indicativo ${o.call}!

Para confirmar o seu endereço de e-mail, abra este link (válido 48 horas):
${o.link}

Depois, ${o.approval ? 'o pedido segue para o administrador. Receberá um e-mail de boas-vindas assim que a conta estiver ativa.' : 'a sua conta fica logo ativa: receberá um e-mail de boas-vindas.'}

Entretanto, pode consultar o guia do utilizador:
${o.guide}

Se não fez este pedido, ignore simplesmente este e-mail: nada será criado.

${SIGN}`,
    welcomeSubj: (c) => `Bem-vindo ao SWISSLOG Web, ${c}!`,
    welcome: (o) => `Olá ${o.name},

Bem-vindo ao SWISSLOG Web! A sua conta ${o.call} está ativa.

O SWISSLOG Web retoma os menus, as janelas e o funcionamento do SWISSLOG 5 para Windows, mas funciona no navegador: o seu registo está no servidor e pode consultá-lo a partir do PC, de um tablet ou de um telemóvel. O seu registo está separado dos registos dos outros utilizadores.

▶ Entrar: ${o.base}
   Indicativo: ${o.call} — palavra-passe: ${o.byAdmin ? 'a que o administrador lhe comunicou' : 'a escolhida na inscrição'}.
   Marque «Manter a sessão 30 dias» para não ter de a voltar a escrever nesse aparelho.

▶ O guia do utilizador, em português: ${o.guide}
   (também no programa: Ajuda › Guia do utilizador)

PARA COMEÇAR
1. Importe o seu registo: Ficheiro › Importar QSOs … › Ficheiro ADIF (uma exportação do Swisslog ou de qualquer outro programa). Os QSO já presentes não são importados duas vezes.
2. A sua estação: separador «O meu QTH» da janela Adicionar QSOs (indicativo, locator, local de estação LoTW…).
3. O seu transceptor, ligado por USB ao PC (Chrome ou Edge): Opções › Interface transceptor.
4. WSJT-X, JTDX, MSHV, JS8Call: Opções › Interface modos digitais › WSJT-X… definições UDP — cada QSO terminado chega sozinho ao registo.
5. As QSL eletrónicas: Ferramentas › Sincronização LOTW, Ferramentas › Sincronização eQSL, e Opções › Livros de registo online para Club Log, QRZ, HamQTH…
6. Também usa o Swisslog no PC? Ficheiro › Sincronizar com o Swisslog (PC) mantém os dois registos atualizados, nos dois sentidos.

O registo é seu: Ficheiro › Cópia de segurança permite descarregar a qualquer momento uma cópia completa.

Uma pergunta, uma ideia, um problema? Responda simplesmente a este e-mail.

Bons DX!
${SIGN}`,
  },
  nl: {
    confirmSubj: (c) => `SWISSLOG Web: bevestig je inschrijving (${c})`,
    confirm: (o) => `Hallo ${o.name},

Bedankt voor je inschrijving bij SWISSLOG Web met de roepnaam ${o.call}!

Bevestig je e-mailadres via deze link (48 uur geldig):
${o.link}

Daarna ${o.approval ? 'gaat je aanvraag naar de beheerder. Je krijgt een welkomstmail zodra je account actief is.' : 'is je account meteen actief: je krijgt een welkomstmail.'}

Ondertussen kun je de gebruikershandleiding al bekijken:
${o.guide}

Heb je je niet ingeschreven? Negeer deze e-mail dan gewoon: er wordt niets aangemaakt.

${SIGN}`,
    welcomeSubj: (c) => `Welkom bij SWISSLOG Web, ${c}!`,
    welcome: (o) => `Hallo ${o.name},

Welkom bij SWISSLOG Web! Je account ${o.call} is actief.

SWISSLOG Web neemt de menu’s, vensters en bediening van SWISSLOG 5 voor Windows over, maar werkt in je browser: je logboek staat op de server en je bereikt het vanaf je pc, een tablet of een telefoon. Je logboek staat los van dat van de andere gebruikers.

▶ Aanmelden: ${o.base}
   Roepnaam: ${o.call} — wachtwoord: ${o.byAdmin ? 'het wachtwoord dat de beheerder je gaf' : 'het wachtwoord dat je bij de inschrijving koos'}.
   Vink „30 dagen aangemeld blijven” aan, dan hoef je het op dat toestel niet opnieuw te typen.

▶ De gebruikershandleiding, in het Nederlands: ${o.guide}
   (ook in het programma: Help › Gebruikershandleiding)

ZO BEGIN JE
1. Importeer je logboek: Bestand › QSO's importeren … › ADIF-bestand (een export uit Swisslog of een ander logprogramma). QSO's die er al in staan, worden niet dubbel geïmporteerd.
2. Je station: tabblad „Mijn QTH” van het venster QSO's toevoegen (roepnaam, locator, LoTW-stationslocatie…).
3. Je transceiver, via USB aan de pc (Chrome of Edge): Opties › Transceiverinterface.
4. WSJT-X, JTDX, MSHV, JS8Call: Opties › Interface digitale modes › WSJT-X… UDP-instellingen — elke afgewerkte QSO komt vanzelf in het logboek.
5. Elektronische QSL's: Extra › LOTW-synchronisatie, Extra › eQSL-synchronisatie, en Opties › Online logboeken voor Club Log, QRZ, HamQTH…
6. Gebruik je ook Swisslog op je pc? Bestand › Synchroniseren met Swisslog (pc) houdt beide logboeken in twee richtingen bij.

Je logboek is van jou: met Bestand › Back-up download je op elk moment een volledige kopie.

Een vraag, een idee, een probleem? Antwoord gewoon op deze e-mail.

Veel plezier en goede verbindingen!
${SIGN}`,
  },
};
const pick = (lang) => T[lang] || T.fr;
// o = { name, call, base, link?, approval? } ; lang = langue de l'inscription
function confirmMail(lang, o) { const t = pick(lang), lg = T[lang] ? lang : 'fr'; const x = { ...o, guide: `${o.base}/guide?lang=${lg}` }; return { subject: t.confirmSubj(o.call), text: t.confirm(x) }; }
function welcomeMail(lang, o) { const t = pick(lang), lg = T[lang] ? lang : 'fr'; const x = { ...o, guide: `${o.base}/guide?lang=${lg}` }; return { subject: t.welcomeSubj(o.call), text: t.welcome(x) }; }
module.exports = { confirmMail, welcomeMail, LANGS: Object.keys(T) };
