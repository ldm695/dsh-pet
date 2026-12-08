/**
 * 设置页法语文案；键集与 zh 完全一致。
 */
import type { Key } from './zh.ts';

export const fr: Record<Key, string> = {
  nav: 'Configuration des compagnons',
  'settingsGroup.general': 'Général',
  'settingsGroup.web': 'Paramètres propres au Web',
  'settingsGroup.desktopPet': 'Paramètres propres au bureau',
  desktopSettingsTitle: 'Paramètres du bureau',
  desktopSettingsHint: 'Ces options ne concernent que les fenêtres transparentes du bureau.',
  intro:
    "Gérez plusieurs compagnons : chacun a sa taille et sa position (appliquées immédiatement après l'enregistrement).",
  // 卡片标题与卡片级说明；说明统一进问号气泡。
  petCardTitle: 'Compagnon',
  avatarLabel: 'Avatar',
  avatarHint:
    'La petite image affichée à côté des messages de ce compagnon dans le panneau de discussion. Sans envoi, le logo par défaut du plugin est utilisé ; un envoi prend effet immédiatement et remplace le précédent, sans cliquer sur « Enregistrer ».',
  avatarUpload: 'Envoyer un avatar',
  avatarChange: 'Changer',
  avatarUploading: 'Envoi…',
  avatarUploaded: 'Avatar mis à jour',
  petCardHint:
    'Réglages par compagnon : nom / taille / affichage / coin / décalages / les quatre interrupteurs de fonctionnalités. Cliquez sur « Enregistrer » en bas pour appliquer immédiatement.',
  globalTitle: 'Interrupteurs globaux',
  globalHint:
    "Partagés par tous les compagnons (un pet pack peut les remplacer dans son propre fichier de type). Ces interrupteurs ne modifient que l'état local et sont écrits dans la configuration utilisateur lors de l'enregistrement (jamais immédiatement) ; les notifications système sont relues juste après l'enregistrement, sans rafraîchir la page.",
  displayPriorityLabel: 'Priorité de la fenêtre',
  displayPriorityHint:
    'Réglage global du mode bureau. Windows détecte les applications en plein écran ; le mode maximisé masque aussi les compagnons sur l’écran de la fenêtre maximisée. macOS suit les espaces plein écran ; Linux ne détecte pas les fenêtres des autres applications.',
  'displayPriority.always-on-top': 'Toujours au premier plan',
  'displayPriority.hide-on-fullscreen': 'Masquer en plein écran',
  'displayPriority.hide-on-fullscreen-or-maximized': 'Masquer en plein écran ou si maximisée',
  'displayPriority.normal': 'Niveau de fenêtre normal',
  desktopWindowModeLabel: 'Mode de fenêtre multi-compagnons',
  desktopWindowModeHint:
    'Mode bureau uniquement : le mode fusionné par écran sert à capturer ensemble les compagnons d’un même écran. Les fenêtres indépendantes servent à capturer chaque compagnon séparément ou à examiner son comportement individuellement. Redémarrage du helper ou de l’application requis.',
  'desktopWindowMode.per-display': 'Fusionné par écran',
  'desktopWindowMode.per-pet': 'Fenêtre indépendante par compagnon',
  desktopHwAccelToggle: 'Accélération matérielle (Windows)',
  desktopHwAccelToggleHint:
    'Mode bureau Windows uniquement : désactivée par défaut, avec rendu logiciel. Activez-la pour utiliser le GPU et observer la charge CPU ou le comportement des animations. Désactivez-la si le pilote graphique ou le bureau à distance provoque des problèmes de transparence (redémarrage requis).',
  cornerHint: "Le coin de l'écran auquel le compagnon se colle (par zone de travail de chaque écran en mode bureau).",
  marginXHint: "Distance horizontale au coin choisi (px) ; n'importe quel nombre.",
  marginYHint: "Distance verticale au coin choisi (px) ; n'importe quel nombre.",
  // 「/」命令菜单的行标题（图标由 app.ts 经 command-faces.ts 补上）。
  'cmd.chat': 'Discussion',
  'cmd.pet': 'Compagnon',
  'cmd.balance': 'Solde',
  'shortcut.open': 'Ouvrir le chat du compagnon',
  'shortcut.chat': 'Ouvrir la fenêtre de chat',
  'shortcut.hear': 'Saisie vocale',
  'shortcut.capture': 'Capture d’écran vers le chat',
  shortcutCardTitle: 'Raccourcis',
  shortcutCardHint: 'Deux groupes une fois déployé : raccourcis du compagnon et raccourcis globaux.',
  shortcutRowChat: 'Ouvrir le chat',
  shortcutRowHold: 'Maintenir pour parler',
  shortcutRowHear: 'Saisie vocale',
  shortcutRowCapture: 'Capture d’écran',
  shortcutRowPaste: 'Coller une image',
  shortcutRowTodo: 'Tâches',
  shortcutRowSleep: 'Dormir / réveiller',
  shortcutRowDisplay: 'Position d’affichage',
  shortcutRowSidebar: 'Ouvrir le chat latéral',
  shortcutGroupPet: 'Raccourcis du compagnon',
  shortcutGroupPetHint:
    'Sur le web, il suffit de survoler le compagnon. Dans la fenêtre du bureau, cliquez d’abord sur le compagnon pour qu’il prenne le focus clavier.',
  shortcutGroupGlobal: 'Raccourcis globaux',
  shortcutGroupGlobalHint:
    'Distribués par DSH dans le web et la fenêtre du bureau ; modifiables dans Réglages → Général → Raccourcis.',
  petsLabel: 'Compagnons',
  add: 'Ajouter un compagnon',
  remove: 'Supprimer',
  confirmRemove: 'Supprimer le compagnon « {id} » ?',
  confirmTitle: "Confirmer l'action",
  cancel: 'Annuler',
  ok: 'Compris',
  atLeastOne: 'Gardez au moins un compagnon.',
  emptyPets: "Aucun compagnon pour l'instant — cliquez sur « Ajouter un compagnon » pour en créer un.",
  sizeLabel: 'Taille (largeur px)',
  sizeHint: 'La hauteur est automatique = largeur × 9/16.',
  sizePercentLabel: 'Largeur d’écran max (%)',
  sizePercentHint:
    'Part de la largeur d’écran que le pet peut occuper : 100 = jamais plus large qu’un écran (identique au px sur une fenêtre large) ; 30–40 le rend nettement plus petit sur téléphone sans changer le bureau. Calculé une fois au chargement ; rechargez après redimensionnement.',
  nameLabel: 'Nom',
  nameHint:
    "Affiché au survol du compagnon et ajouté aux personas de l'IA (« votre nom est X »). Les doublons sont permis ; laissé vide, l'identifiant du compagnon est utilisé.",
  personaLabel: 'Persona (facultatif)',
  personaHint:
    "Ne concerne que ce compagnon. Laissez vide pour suivre le persona de l'entrée — le texte grisé dans le champ est exactement celui-ci. Le system réellement envoyé au modèle = ce texte + la ligne « votre nom est <nom> » ajoutée automatiquement + le contexte temporel courant ; ne répétez donc ni le nom ni la date ici.",
  personaCount: '{n} caractères',
  balanceEnabled: 'Fonction solde',
  balanceEnabledHint: 'Ce compagnon affiche les bulles de solde et joue les animations de solde disponibles.',
  whisperEnabled: 'Murmures',
  whisperEnabledHint:
    'Ce compagnon génère périodiquement une phrase avec IA et joue les animations de murmure disponibles (persona vide : suit l’entrée).',
  workStatusEnabled: "Suivi de l'état de travail",
  workStatusEnabledHint:
    'Ce compagnon affiche les bulles d’état de travail et joue les animations correspondantes disponibles, sans appel au modèle.',
  fixedEnabled: 'Compagnon fixe',
  fixedEnabledHint:
    'Réglage indépendant pour le Web et le bureau. Une fois activé, le compagnon ne se déplace ni ne cède sa place automatiquement sur cette surface ; les actions manuelles restent actives.',
  horizontalOnly: 'Déplacement horizontal uniquement',
  horizontalOnlyHint:
    'Réglage indépendant pour le Web et le bureau. Le compagnon se déplace uniquement à l’horizontale, sans déplacement diagonal ni vertical. Indisponible s’il est fixé sur cette surface.',
  horizontalOnlyWeb: 'Web',
  horizontalOnlyDesktop: 'Bureau',
  muteVoiceWhenHidden: 'Couper la voix lorsque l’animal est masqué',
  muteVoiceWhenHiddenHint:
    'Désactive la voix de cet animal lorsqu’il est masqué. Non modifiable si toutes les sorties vocales sont désactivées.',
  displayLabel: 'Affichage',
  displayHint: 'web = navigateur seul / desktop = bureau seul / both = les deux / none = aucun',
  'display.web': 'Navigateur seul',
  'display.desktop': 'Bureau seul',
  'display.both': 'Les deux',
  'display.none': 'Aucun',
  cornerLabel: 'Position',
  'corner.top-left': 'En haut à gauche',
  'corner.top-right': 'En haut à droite',
  'corner.bottom-left': 'En bas à gauche',
  'corner.bottom-right': 'En bas à droite',
  marginX: 'Décalage horizontal',
  marginY: 'Décalage vertical',
  save: 'Enregistrer',
  saveHotkey: 'Ctrl+S / Cmd+S',
  sync: 'Rétablir les valeurs par défaut',
  confirmSync:
    'Rétablir la configuration par défaut ? La configuration intégrée remplacera la configuration utilisateur ; vos personnalisations actuelles seront perdues.',
  modeCombinationBody:
    'Avec « Verrouiller sur l’écran actuel » et « Regroupement » activés, les animaux se rassemblent sur l’écran du centre virtuel et y restent. Les animaux endormis sont déplacés immédiatement. Les animaux fixes ou limités aux déplacements horizontaux conservent leurs restrictions et rejoignent le groupe après leur suppression.',
  modeCombinationConfirm: 'Activer',
  modeCombinationImmediate: 'Rassembler maintenant',
  groupingGathered: 'Les animaux se rassemblent.',
  groupingGatherFailed: 'Impossible de rassembler les animaux. Vérifiez que le Helper de bureau fonctionne.',
  groupingGatherNow: 'Rassembler maintenant',
  corruptTitle: 'Configuration utilisateur corrompue — non enregistrée',
  corruptConfirm: 'Enregistrer quand même',
  corruptBody:
    'Le fichier de configuration utilisateur est illisible (corrompu, JSON/JSONC invalide) : {path}. Enregistrer maintenant le reconstruit à partir de la liste blanche — tout son contenu actuel (animations / physics / memes, etc.) sera perdu. Annuler = ne pas toucher au fichier (corrigez-le puis enregistrez) ; Confirmer = enregistrer quand même (le contenu actuel du fichier est abandonné).',
  syncHint:
    "« Rétablir les valeurs par défaut » écrit la configuration intégrée (commentaires et tous les champs avancés compris) dans le fichier de configuration utilisateur, en écrasant vos personnalisations ; le fichier est ensuite modifiable directement. Deux réserves : (1) une fois créé, ce fichier est une couche de remplacement explicite — les changements ultérieurs des valeurs par défaut intégrées ne s'appliquent pas automatiquement (sauf un nouveau rétablissement ou la suppression du fichier) ; (2) cliquer sur « Enregistrer » sur cette page réécrit le fichier à partir d'une liste blanche — les valeurs sont conservées, les commentaires disparaissent.",
  configMeta: 'Configuration avancée (fichiers)',
  configMetaHint:
    "La configuration utilisateur peut remplacer la liste des compagnons / les pools d'animation / les poids ; rechargez la page ou redémarrez pour appliquer : rafraîchissez la page dans le navigateur, ou sur le bureau, clic droit sur un compagnon → « Recharger la configuration » (reconstruit toutes les fenêtres de compagnons). La configuration par défaut est la référence complète.",
  defaultConfig: 'Configuration par défaut (lecture seule, référence complète)',
  userConfig: 'Configuration utilisateur (remplacements personnalisés)',
  todosFile: 'Données de tâches (texte, échéance et état ; les supprimer vide toutes les tâches)',
  animationDir: 'Dossier des animations (pour ajouter ou personnaliser des animations)',
  memesDir: 'Dossier des mèmes (pour ajouter ou personnaliser des images)',
  logFile: 'Fichier journal (pour le dépannage ; peut être vidé)',
  logFileNote:
    "L'application de bureau n'a pas de console : tous les journaux d'exécution du plugin (démarrage, plantages / redémarrages des compagnons, erreurs et avertissements) sont écrits dans ce seul fichier — joignez-le à vos rapports de problème. Limité à 1 Mo ; une fois plein, seuls les 512 Ko les plus récents sont conservés.",
  saved: 'Enregistré — les compagnons sont à jour immédiatement.',
  loadError: 'Échec du chargement de la configuration',
  saveError:
    "Échec de l'enregistrement de la configuration. Vérifiez la connexion au serveur, les droits d'écriture du dossier de configuration et le journal du serveur.",
  controlPriority:
    "Le contrôle du bureau a été transféré à une autre application. Enregistrez ou synchronisez les paramètres dans l'application qui contrôle actuellement le bureau.",
  controlReadOnly:
    "Le contrôle du bureau a été transféré à une autre application. Cette page est en lecture seule ; ouvrez les paramètres depuis l'application qui contrôle actuellement le bureau.",
  savePartialControlPriority:
    "La configuration principale a été enregistrée, mais le contrôle a changé avant l'enregistrement des types suivants : {names}. Enregistrez-les à nouveau dans l'application qui contrôle actuellement le bureau.",
  saveInvalid: "Échec de l'enregistrement : configuration invalide. Vérifiez les valeurs et réessayez.",
  syncError:
    "Échec de la synchronisation. Vérifiez la connexion au serveur et les droits d'écriture du dossier de configuration.",
  loading: 'Chargement de la configuration…',
  retry: 'Réessayer',
  invalid: "Vérifiez votre saisie : la taille doit être positive ; les marges peuvent être n'importe quel nombre.",
  busy: 'Enregistrement…',
  extraPetsHint:
    "{n} autre(s) type(s) proviennent de fichiers du dossier pet/ (<nom>-config.json + <nom>-animation/) ; basculez dessus dans la ligne « Types » ci-dessus. L'enregistrement écrit dans la configuration propre à chaque pack, jamais dans main-config.jsonc.",
  kindLabel: 'Types',
  kindMain: 'Intégré',
  lastOfKind:
    "« {entry} » n'a plus que ce compagnon — le supprimer ferait disparaître tout le type. Pour le retirer complètement, supprimez les fichiers du pack.",
  savePartial:
    "Compagnons principaux enregistrés, mais {names} n'ont pas pu être écrits : vérifiez que la configuration du pack est valide et que le dossier est accessible en écriture.",
  notifyToggle: 'Notifications système',
  notifyToggleHint:
    "Notifications du système d'exploitation (en bas à droite du bureau) pour la fin d'une conversation, les échecs, les demandes de permission et les questions. Par défaut, uniquement lorsque cette fenêtre n'a pas le focus.",
  notifyWhenFocusedToggle: 'Notifier aussi au premier plan',
  notifyWhenFocusedToggleHint:
    "Affiche les notifications et lit les lignes d'état du travail même lorsque cette page est visible et que la fenêtre a le focus. Désactivé par défaut — activez-le pour ne pas manquer les fins et les échecs pendant que vous regardez la fenêtre.",
  clickSoundToggle: 'Son au clic',
  clickSoundToggleHint:
    "Joue le son intégré (assets/sound/click-duck.wav, volume 0,5) quand on clique sur un compagnon ; les clics répétés en moins de 100 ms ne sonnent qu'une fois, donc plusieurs compagnons ne se superposent jamais. Désactivez-le pour un silence total. Écrit dans la configuration utilisateur avec « Enregistrer ».",
  whisperImageToggle: 'Images des murmures',
  whisperImageToggleHint:
    "Joindre un mème tiré au hasard dans le pool à chaque murmure (la correspondance des images se trouve dans le champ memes, au niveau supérieur de la configuration). Tokens : un murmure appelle déjà le modèle à chaque cycle ; l'image ajoute seulement le nom + la description de ce mème (environ 100 caractères / ~60 tokens) à la même requête — négligeable.",
  chatImageToggle: 'Images de discussion',
  chatImageToggleHint:
    "L'IA choisit un mème du pool adapté au contexte (facultatif ; la correspondance se trouve dans le champ memes, au niveau supérieur de la configuration). Tokens : chaque message transporte tout le catalogue — actuellement environ 1,1 k caractères (~650 tokens, soit environ 11 fois le cas des murmures) et cela croît avec le nombre d'images ; désactivé, rien du tout n'est ajouté.",
  chatAnimationToggle: 'Actions en discussion',
  chatAnimationToggleHint:
    "Une fois activé, la requête de discussion transporte la liste des animations jouables (toutes les actions de animations.categories) : si le modèle estime que la réplique joue réellement l'une d'elles, le compagnon la joue immédiatement ; sinon il répond seulement en texte. Tokens : chaque message transporte toute la liste ; désactivé, rien n'est ajouté. Valeur par défaut globale pour tous les compagnons (un pet pack peut la surcharger dans son propre fichier de configuration).",
  confineToggle: "Limiter à l'écran actuel",
  groupingToggle: 'Regrouper les animaux',
  groupingToggleHint:
    'Les animaux du même environnement se répartissent autour d’un centre mobile et se déplacent progressivement. Modifiable uniquement lorsque au moins deux animaux sont visibles sur le bureau ou dans les deux environnements. Ceux limités au mouvement horizontal ne participent pas.',
  groupingCenterIntervalLabel: 'Intervalle du centre virtuel (minutes)',
  groupingCenterIntervalHint: 'Minimum 30 minutes, valeur par défaut 60 minutes.',
  groupingFixedCenterToggle: 'Point de focus fixe',
  groupingFixedCenterToggleHint:
    'Utilise un point fixe au lieu d’actualiser le centre périodiquement. Changez-le avec « Choisir le centre virtuel ».',
  groupingFixedCenterHint:
    'Utilise un point fixe au lieu d’actualiser le centre périodiquement. Choisissez « Choisir le centre virtuel » pour le déplacer. Position actuelle :',
  groupingTitle: 'Regrouper les animaux',
  groupingHint: 'Une fois activé, au moins deux compagnons se rassemblent autour du centre virtuel.',
  groupingRefresh: 'Actualiser le centre virtuel',
  groupingPick: 'Choisir le centre virtuel',
  groupingShowCenter: 'Afficher le centre virtuel',
  groupingCenterShowing: 'Affichage du centre virtuel…',
  groupingCenterShown: 'Le centre virtuel est marqué sur le bureau pendant 5 secondes.',
  groupingCenterUnavailable: 'Aucun centre virtuel valide ou la disposition des écrans a changé.',
  groupingDesktopRuntimeUnavailable: 'Le Helper de bureau est indisponible.',
  groupingRefreshing: 'Actualisation du centre virtuel…',
  groupingRefreshed: 'Centre virtuel actualisé : {point}',
  groupingPicked: 'Centre virtuel défini sur : {point}',
  groupingPicking: 'Cliquez sur n’importe quel écran ; Échap annule.',
  groupingCenterSet: 'Centre virtuel défini sur {point}',
  groupingPickCancelled: 'Sélection du point annulée.',
  groupingCenterFailed: 'L’opération sur le centre virtuel a échoué.',
  groupingUnavailable: 'Au moins deux animaux doivent être affichés sur le bureau ou dans les deux environnements.',
  groupingDesktopOnly: 'Sélectionnez un point dans la fenêtre de paramètres Standalone.',
  groupingSaveHint:
    'L’actualisation et la sélection s’appliquent immédiatement au groupe actuel ; l’intervalle s’applique après l’enregistrement.',
  confineToggleHint:
    "Multi-écrans : une fois activé, le compagnon reste sur l'écran où il se trouve — un compagnon lancé ne rebondit que sur l'écran du relâchement (les jointures d'écrans font office de murs, il ne passe pas sur l'écran voisin) et l'errance autonome ne se fait que sur l'écran actuel (tout pas qui franchirait la jointure est annulé). Désactivé, il traverse les écrans comme d'habitude. Mode bureau uniquement — l'overlay du navigateur reste de toute façon dans la zone visible.",
  trayToggle: 'Zone de notification',
  trayToggleHint:
    "Affiche une icône dans la zone de notification (barre de menus sur macOS) dès que le mode bureau démarre. Elle liste tous les compagnons de la configuration et permet de basculer chacun entre bureau et web / aucun — y compris ceux qui ne sont pas sur le bureau et n'ont donc aucune fenêtre à cliquer droit. Une fois désactivée, ramener un compagnon sur le bureau exige d'ouvrir le navigateur (la page de configuration, ou un clic droit sur le compagnon web). Windows range déjà ces icônes dans le panneau « icônes masquées ». Mode bureau uniquement.",
  voiceTitle: 'Synthèse vocale',
  voiceHint:
    "Quatre interrupteurs et une voix : chaque type de parole a son propre interrupteur, aucun ne dépend d'un autre. Tout est désactivé par défaut et écrit dans la configuration utilisateur lors de l'enregistrement (jamais immédiatement).",
  voiceEnabled: 'Lire les murmures manuels',
  voiceEnabledHint:
    "Lit les murmures déclenchés par le clic droit ou une commande slash, ainsi que les réponses de discussion. Le bouton haut-parleur du panneau de discussion lit une seule réplique dès que vous appuyez. Cela ne décide que du son émis : bulles, mémoire de discussion et pop-ups de notification système restent intacts ; un échec de synthèse est seulement journalisé et n'interrompt jamais la conversation.",
  voiceWhisperEnabled: 'Lire les murmures',
  voiceWhisperEnabledHint:
    "Lit le murmure généré périodiquement. Désactivé par défaut — les murmures sont une narration de fond et ne doivent pas faire de bruit sans qu'on le demande.",
  voiceTodoEnabled: 'Lire les rappels de tâches',
  voiceTodoEnabledHint:
    "Lit un rappel de tâche à son échéance (la bulle s'affiche toujours ; cet interrupteur décide seulement s'il est lu). Désactivé par défaut.",
  voiceNotifyEnabled: "Lire l'état de travail",
  voiceNotifyEnabledHint:
    "Lit une réplique d'état de travail configurée quand une tâche se termine, échoue ou attend votre confirmation. Comme les notifications système, elle n'est lue que lorsque vous n'êtes pas sur cette page (autre application, sans focus, réduite) — aucune interruption pendant que vous regardez l'écran. Seule la réplique configurée est lue, jamais le détail de la tâche. Désactivé par défaut.",
  voiceNameLabel: 'Voix',
  voiceNameHint:
    "Quelle voix lit le texte. Les voix viennent de l'implémentation de synthèse ; d'autres apparaissent avec une autre implémentation.",
  speechProviderLabel: 'Reconnaissance vocale',
  speechProviderHint:
    "Quelle implémentation transcrit l'enregistrement. Plusieurs options n'apparaissent qu'avec un plugin de saisie vocale installé ; le choix est enregistré et un fournisseur absent échoue au lieu de basculer.",
  voiceVolumeLabel: 'Volume',
  voiceVolumeHint:
    'Volume de lecture en décimal 0–1 : 1 correspond au volume maximal (100 %), 0 coupe le son. Seule l’intensité change et l’audio n’est pas resynthétisé, donc le régler ne coûte rien de plus. Les quatre types de parole partagent ce même volume.',
  environmentTitle: 'Environnement et localisation',
  environmentHint: 'Quelle ville sert à la météo. Les modifications sont écrites avec « Enregistrer ».',
  environmentCityLabel: 'Ville',
  environmentCityHint: 'Saisissez un nom de ville — forme courte ou officielle complète.',
  environmentCityPlaceholder: 'Vide = automatique',
  environmentDetect: 'Détecter',
  environmentDetected: 'Rempli : {city}',
  environmentDetectFailed: 'Échec de la détection — saisissez la ville manuellement',
  physicsTitle: 'Physique (ressenti du glisser-lancer)',
  physicsHint:
    "Valeurs par défaut globales, partagées par tous les compagnons (un pet pack peut les remplacer dans son propre fichier de type) ; écrites dans la configuration utilisateur lors de l'enregistrement (jamais immédiatement). Appliquées immédiatement dans le navigateur ; sur le bureau, après que l'enregistrement a rechargé les fenêtres des compagnons.",
  mobileTitle: 'Effets mobiles',
  mobileHint:
    "Ces réglages n'ont de sens que dans un navigateur mobile : la vibration exige un moteur, les deux interrupteurs de mouvement exigent des capteurs d'inclinaison / d'accélération, et ces capteurs ne fonctionnent qu'en HTTPS ou sur localhost.",
  'physics.gravity': 'Gravité',
  'physics.gravityHint':
    'px/s², plus la valeur est élevée, plus la chute est rapide ; 0 = apesanteur (trajectoire rectiligne uniforme)',
  'physics.restitution': 'Rebond',
  'physics.restitutionHint':
    '0 à 1, proportion de vitesse conservée lors du rebond contre un mur ou le sol (1 = parfaitement élastique, 0 = arrêt net)',
  'physics.groundFriction': 'Frottement de contact',
  'physics.groundFrictionHint':
    'par seconde, atténuation de la vitesse le long de toute surface touchée (mur, sol, plafond) ; 0 = verglas partout',
  'physics.throwPower': 'Force de lancer',
  'physics.throwPowerHint':
    '> 0, multiplicateur global du suivi ressort et de la vitesse de lancer (1 = valeur par défaut ; plus haut = suivi plus ferme et lancers plus violents)',
  physicsCeilingBounce: 'Rebond au plafond',
  physicsCeilingBounceHint: "Désactivé, un lancer peut sortir par le haut de l'écran (la gravité le ramène)",
  physicsPetCollision: 'Collisions entre compagnons',
  physicsPetCollisionHint:
    'Un compagnon en vol rebondit sur les autres en conservant la quantité de mouvement (masse ∝ taille²)',
  physicsHaptic: 'Vibration aux collisions',
  physicsHapticHint:
    'Une vibration par impact (murs, sol, plafond, autres compagnons). Fonctionne dans Chrome/Edge ; pas sur iOS ni dans les coques WebView comme Via. Le mode Ne pas déranger la bloque.',
  physicsTilt: 'Gravité par inclinaison',
  physicsTiltHint:
    'Inclinez le téléphone : la gravité suit (valeur = celle ci-dessus) ; avec une gravité à 0, l’inclinaison n’a aucun effet. Nécessite HTTPS/localhost.',
  physicsShake: 'Secouer pour lancer',
  physicsShakeHint:
    'Secouez pour lancer le compagnon dans le sens du geste ; la force suit throwPower. Indépendant de la gravité, donc utilisable à gravité 0. Nécessite HTTPS/localhost.',
  invalidPhysics:
    'Vérifiez les paramètres physiques : gravité / frottement au sol ≥ 0, rebond entre 0 et 1, force de lancer > 0.',
  fontTitle: 'Apparence et police',
  fontHint:
    "La famille s'applique aux interfaces dessinées par DSH Pet : bulles, infobulles, menus contextuels, fenêtres de discussion, panneaux de tâches, scores et pages de réglages. La taille ne concerne toujours que les bulles et les infobulles. Les menus de la zone de notification, les notifications et les dialogues natifs sont dessinés par le système et ne changent pas. Valeur globale partagée, remplaçable par un pet pack ; cliquez sur « Enregistrer » pour l'appliquer.",
  fontFamilyLabel: 'Police',
  uiThemeLabel: 'Thème de l’interface',
  uiThemeSystem: 'Suivre le système',
  uiThemeLight: 'Jour',
  uiThemeDark: 'Nuit',
  uiThemeHint: 'Suit le thème Windows actuel par défaut ; Jour ou Nuit fixe la palette.',
  fontFamilyHint:
    "« Bonbon (intégrée) » est fournie avec le plugin ; les autres sont des polices système. Si une police manque sur la machine, la pile passe à la suivante (jamais de vide ni d'erreur).",
  fontSizeLabel: 'Taille de police (px)',
  fontSizeHint:
    "Taille du texte des bulles ; l'infobulle et les petites lignes de la bulle suivent proportionnellement. Plage 4 à 200.",
  fontApplyMenuToggle: 'Appliquer au menu contextuel',
  fontApplySettingsToggle: 'Appliquer à la page de réglages',
  fontFollowToggle: "Mettre la police à l'échelle du compagnon",
  fontFollowToggleHint:
    'Activé (par défaut) : la police grandit avec le compagnon — à 462 px de largeur, elle correspond exactement à la taille ci-dessus. Désactivé : la taille reste fixe quelle que soit la taille du compagnon.',
  invalidFont:
    'Vérifiez les réglages de police : la famille doit figurer dans la liste et la taille doit être un nombre entre 4 et 200.',
  'font.candy': 'Bonbon (intégrée)',
  'font.yahei': 'Microsoft YaHei / PingFang',
  'font.youyuan': 'YouYuan',
  'font.kaiti': 'KaiTi',
  'font.simsun': 'SimSun',
  'font.comic': 'Comic Sans MS',
  'font.system': 'Police système',
  modelTitle: 'Discussion et modèles',
  modelHint:
    "Quel modèle utilisent les murmures et la discussion, et combien d'historique chaque requête transporte. « Suivre la conversation actuelle » utilise le modèle de votre conversation en cours (par défaut). Valeur globale par défaut : s'applique à tous les compagnons, et un pet pack peut la remplacer dans son propre fichier de type. Les options viennent de la même source que le sélecteur de modèles de DSH, fournies en direct par l'hôte.",
  modelFollow: 'Suivre la conversation actuelle',
  modelSearch: 'Rechercher un modèle…',
  modelEmpty: 'Aucun modèle correspondant.',
  modelNoModels: 'Aucun modèle disponible.',
  modelLoading: 'Actualisation de la liste des modèles…',
  modelTriggerAria: 'Choisir un modèle, actuellement {model}',
  modelUnknown: ' (configuration actuelle, absent de la liste)',
  modelNone: 'Aucun modèle disponible pour ce fournisseur',
  whisperModelLabel: 'Modèle des murmures',
  chatModelLabel: 'Modèle de discussion',
  modelFieldHint:
    '« Suivre la conversation actuelle » utilise le modèle de la conversation ; si un modèle choisi échoue, le plugin revient au modèle de la conversation et réessaie une fois.',
  invalidModel:
    'Vérifiez les réglages de modèle : choisissez à la fois un fournisseur et un modèle, ou laissez les deux vides (suivre la conversation actuelle).',
  modelCatalogFailed:
    'Échec du chargement de la liste des modèles (rafraîchissez la page pour réessayer) ; vos valeurs actuelles sont conservées telles quelles.',
  chatMemory: "Tours d'historique de discussion",
  chatMemoryHint:
    'Nombre de tours récents transportés par chaque requête de discussion (1 tour = 1 question + 1 réponse ; 0 = aucun historique, chaque message repart de zéro). La mémoire elle-même conserve tout — cette valeur décide seulement de ce qui entre dans le contexte : plus elle est élevée, plus le compagnon se souvient, et plus cela coûte de tokens. Valeur globale par défaut, partagée par tous les compagnons (un pet pack peut la remplacer dans son propre fichier de type).',
  invalidChatMemory: "Vérifiez les tours d'historique : il faut un nombre ≥ 0.",
  chatImageLimit: "Limite d'images de discussion",
  chatImageLimitHint:
    'Nombre maximal de mèmes proposés au modèle pendant la discussion (« N premiers » = les N premières entrées de la configuration ; déplacez en tête celles que vous voulez voir partir en priorité). Toute la liste est jointe à chaque message et les tokens croissent linéairement avec le nombre, donc une longue liste coûte cher ; la limiter aux N premières restreint le choix du modèle à celles-là. 0 = aucune limite (tout envoyer). Valeur intégrée par défaut : 10. Valeur globale par défaut, partagée par tous les compagnons (un pet pack peut la remplacer dans son propre fichier de type). Discussion uniquement — un murmure ne porte que le mème tiré.',
  invalidChatImageLimit: "Vérifiez la limite d'images de discussion : il faut un nombre ≥ 0 (0 = aucune limite).",
  whisperPeriod: 'Intervalle de murmure (sec)',
  whisperPeriodHint: 'Par défaut 300 s (5 min) ; concerne les murmures planifiés, modifiable par pet pack.',
  invalidWhisperPeriod: "Vérifiez l'intervalle de murmure : il faut un nombre entre 1 et 2147483.",
  whisperValleyToggle: 'Murmures hors pointe uniquement',
  whisperValleyToggleHint:
    'Si activé, les murmures automatiques ne se déclenchent que pendant les heures creuses DeepSeek.',
  notifyTest: 'Tester la notification',
  notifyTestOk: 'Notification de test envoyée — regardez en bas à droite de votre bureau.',
  notifyDenyUnsupported:
    "Les notifications système ne sont pas prises en charge dans cet environnement (pas d'API Notification).",
  notifyDenyBlocked: "L'autorisation de notification est bloquée par le navigateur.",
  notifyDenyRejected: "Vous avez choisi « Bloquer » dans la demande d'autorisation.",
  notifyDenyError: "Échec de la demande d'autorisation",
  notifyGuide:
    "Marche à suivre : cliquez sur l'icône 🔒/ⓘ à gauche de la barre d'adresse → « Paramètres du site » → « Notifications » → choisissez « Autoriser », puis rafraîchissez la page et réessayez.",
  storageTitle: 'Désinstallation et stockage',
  storageHint:
    'Tous les emplacements où ce plugin écrit sur la machine. Supprimer les caches est sans risque (ils sont retéléchargés / reconstruits) ; supprimer les « données utilisateur du plugin » fait perdre la configuration et la mémoire de discussion.',
  'storage.userData':
    'Données utilisateur du plugin : configuration personnalisée main-config.jsonc, mémoire de discussion memory.json, animations personnalisées main-animation/, compagnons fichiers pet/',
  'storage.electron':
    'Runtime Electron du compagnon de bureau (volumineux ; retéléchargé automatiquement au prochain démarrage du mode bureau)',
  'storage.desktopCache':
    "Cache des fenêtres de compagnons et cache d'échelle de l'écran principal (suppression sans risque, reconstruit automatiquement)",
  'storage.electronCache':
    "Cache de téléchargement de l'installateur Electron (suppression sans risque, retéléchargé si besoin)",
  'storage.package':
    'Le plugin lui-même (géré par DSH — retirez-le avec la commande ci-dessous plutôt que de le supprimer à la main)',
  storageMissing: ' (pas encore créé)',
  uninstallTitle: 'Comment désinstaller',
  uninstallStep1:
    "1. Quittez d'abord DSH (le compagnon de bureau s'arrête avec lui) ; ne supprimez pas ces fichiers pendant que le compagnon tourne.",
  uninstallStep2:
    '2. Retirez le plugin lui-même (dans un terminal ; il est aussi retiré de la couche bundle du profil) :',
  uninstallStep3:
    '3. Supprimez les emplacements ci-dessus selon vos besoins : les caches sont sans risque ; supprimer les « données utilisateur du plugin » fait perdre la configuration et la mémoire de discussion (sauvegardez main-config.jsonc si vous voulez le garder).',
  motionTitle: 'Fréquence des actions',
  motionHint:
    "Quatre champs : repos / rotation / déplacement sont modifiables ; l'action aléatoire est calculée (100 − les trois autres). Valeur globale pour tous les compagnons ; un pet pack peut la remplacer dans son fichier de type.",
  'motion.idle': 'Repos',
  'motion.turn': 'Rotation',
  'motion.move': 'Déplacement',
  'motion.action': 'Action aléatoire',
  uninstallCmd: 'dsh plugin --profile {profile} remove dsh-pet',
};
