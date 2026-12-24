# Miamoire

Assistant de gestion domestique. L'application répond à trois questions :

1. **Qu'est-ce que j'ai réellement chez moi ?**
2. **Qu'est-ce que je dois consommer prochainement ?**
3. **Que puis-je cuisiner avec ces aliments, pour un nombre donné de personnes ?**

```text
Application mobile  ──HTTPS──▶  API REST Symfony  ──▶  PostgreSQL managé
React Native + Expo             hébergement permanent        │
      TypeScript                (clés d'API côté serveur)    ├──▶ Open Food Facts
                                                             └──▶ Gemini ou Claude
```

L'application mobile n'appelle jamais Open Food Facts ni le générateur de recettes
directement : tout passe par l'API Symfony, qui garde les clés et met les produits
en cache. L'API et la base vivent sur un hébergement permanent — **l'application ne
dépend d'aucun ordinateur allumé à la maison, et ne demande aucun VPN**.

## Le modèle : catalogue → variante → lot

La distinction structurante du projet, en trois niveaux.

| `Product` | `HouseholdProductVariant` | `StockItem` |
| --- | --- | --- |
| Le catalogue canonique | L'aliment **dans votre foyer** | Ce qui est réellement chez vous |
| « Lait demi-écrémé Lactel, 1 L » | « Lait » — clé culinaire, état, unité | « 2 bouteilles, une expire le 27/07, l'autre le 03/08 » |
| Partagé par tous les foyers, cache Open Food Facts | Appartient à un foyer, porte tout ce qui est corrigeable | Appartient à un foyer, porte la quantité restante |

Le niveau du milieu a été ajouté après coup, parce que son absence produisait trois
défauts qu'aucun réglage ne pouvait corriger :

- corriger le nom ou l'état d'un aliment modifiait le `Product` **partagé**, donc
  ce que voyaient les autres foyers ;
- des tomates fraîches et des tomates en conserve, partageant la clé `tomate`,
  étaient présentées au générateur de recettes comme **une seule quantité** portant
  le trait `canned` — et les lots exprimés dans une autre famille d'unité étaient
  **ignorés en silence** ;
- renommer un aliment ne régénérait pas sa clé culinaire, qui restait attachée à
  l'ancien nom.

Une variante est identifiée par trois choses, et il faut les trois : la **clé
d'ingrédient**, la **famille d'unité** — 3 pièces et 400 g ne s'additionnent pas —
et les **traits**. Cette identité est hachée, et la base la rend unique par foyer :
deux saisies équivalentes retombent sur la même variante, deux stocks distincts ne
peuvent plus fusionner.

Chaque variante porte un identifiant lisible — `tomate`, `tomate-conserve`,
`tomate-piece` — et c'est **lui** que le générateur de recettes recopie. Un modèle
recopie fidèlement un mot ; il abîme un identifiant de trente-six caractères.

Chaque lot reste distinct, ce qui permet la consommation **FEFO** (*First Expired,
First Out*) : retirer 1,5 L de lait vide d'abord la bouteille qui périme le plus tôt.

Aucune quantité ne change sans qu'un `StockMovement` soit écrit. On n'écrase jamais
silencieusement « 1 000 g » par « 700 g » : le journal conserve que 300 g ont été
consommés, ce qui rend les corrections et l'audit possibles.

```bash
# Les aliments qu'un foyer possède sous plusieurs variantes — exactement ce que
# l'ancien modèle fusionnait en une ligne.
php bin/console app:variants:report
```

## Un lot n'est pas un tas : le suivi des exemplaires

Trois sachets de pâtes de 500 g dont 250 g ont servi, ce n'est pas « 1,25 kg de
pâtes entamées ». C'est **un sachet ouvert à 250 g et deux encore scellés**. Un
lot porte donc deux informations de conditionnement, et tout le reste s'en déduit :

| | Rôle |
| --- | --- |
| `packageSize` | la contenance d'un exemplaire — 500 g |
| `openPackageQuantity` | ce qu'il reste dans celui qui est entamé, `null` si aucun ne l'est |

```text
reste hors exemplaire entamé = remainingQuantity − openPackageQuantity
exemplaires fermés           = ce reste ÷ packageSize
```

**Pourquoi deux colonnes plutôt qu'une table d'exemplaires.** Les exemplaires d'un
lot sont homogènes par construction : même variante, même date de péremption, même
contenance, même achat. Une table les stockerait un par un pour ne jamais rien
pouvoir en dire de plus, tout en faisant de `remainingQuantity` une valeur dérivée —
donc deux sources de vérité à tenir d'accord à chaque écriture. La seule chose que
ce modèle interdit est d'avoir deux sachets ouverts en même temps, et c'est
exactement la règle que l'application défend : on finit le paquet entamé avant d'en
ouvrir un autre.

Deux conséquences directes.

- **Prélever une quantité entame le produit.** `StockItem::withdraw()` est la seule
  porte par laquelle une quantité quitte un lot ; elle vide l'exemplaire ouvert, en
  ouvre un autre quand il est fini, et en ouvre un s'il n'y en avait aucun. Le
  défaut corrigé était là : la quantité partait, le produit restait affiché
  « fermé ».
- **Retirer un exemplaire retire le bon.** La contenance était jusqu'ici recalculée
  par `initialQuantity / numberOfPackages`, donc fausse dès la première correction
  de quantité.

## Ce qui périme d'abord, puis ce qui est ouvert

Un paquet entamé se dégrade pendant qu'un paquet scellé attend. Les recettes le
privilégient donc — mais **après** la date de péremption, jamais avant :

| Situation | Ce qui part en premier |
| --- | --- |
| Trois sachets identiques, un entamé | l'entamé |
| Un lot qui périme demain, un lot ouvert qui périme dans un mois | celui qui périme demain |

L'inverse se paierait en produits jetés, c'est-à-dire exactement ce que la priorité
aux produits entamés prétend éviter. La règle vit à deux endroits : dans le tri SQL
de `applyFefoOrder()` pour la déduction, et dans le champ `alreadyOpened` transmis
au générateur pour le choix des ingrédients.

## Plusieurs dates, et les aliments qui n'en ont aucune

Trois yaourts périmant le 27 et deux le 3 août, c'est un seul passage en caisse mais
**deux lots**. Les fondre en un seul ferait mentir la date la plus proche — donc les
alertes, et FEFO. L'écran d'ajout accepte donc une ligne par date, et l'API crée les
lots en une seule transaction : un ajout partiel laisserait un inventaire que
personne n'a saisi.

Les fruits et légumes frais, le vrac, un reste de gratin n'ont **aucune date
imprimée**. Ils entraient jusqu'ici sans date : aucune alerte, aucune priorité, et ils
pourrissaient dans le bac à légumes — précisément le gaspillage que l'application
existe pour éviter.

`ShelfLifeEstimator` en déduit une, à partir de l'aliment, de son état et de l'endroit
où il est rangé : une salade au réfrigérateur tient 4 jours, des pommes de terre au
placard 30. Deux garde-fous :

- la date est **marquée comme estimée** (`expirationIsEstimated`) et l'application ne
  l'affiche jamais comme une date lue — « à vérifier vers le 30/07 », pas « périmé
  depuis 2 jours » ;
- elle est **volontairement courte**. Se tromper court fait vérifier un aliment encore
  bon ; se tromper long fait manger un aliment qui ne l'est plus.

Le rangement prime sur l'aliment : au congélateur, un légume se garde des mois, quel
que soit le légume. `GET /products/shelf-life` prévisualise l'estimation **avec sa
justification** — une estimation qu'on ne peut pas discuter finirait par n'être crue
par personne.

Au placard, une conserve désignée sans ambiguïté — « conserve », « appertisé »,
l'abréviation « CONS » d'un ticket — prend la durée d'une conserve, même si son nom
est celui d'un aliment frais : des haricots verts en conserve ne sont plus « à
vérifier » cinq jours après l'achat. « bocal » et « en boîte » ne suffisent pas (œufs
en boîte, camembert en boîte, foie gras mi-cuit en bocal), pas plus que « sec » ou
« séché » (saucisse sèche) : c'est la durée de l'aliment qui s'applique. Au
réfrigérateur et au congélateur, rien ne change, et la date reste marquée comme
estimée.

### The freezer stops the clock

A lot in the freezer keeps its printed date, and that date stops being a
deadline. `EffectiveUseByCalculator` judges it on a **quality limit**: the later
of the printed date and the freezer duration of the food (minced meat 90 days,
poultry 270, 180 by default), counted from `frozenAt`, else from the purchase.
Past that limit the status is `frozen_past_best` ("À consommer de préférence",
amber), never `expired`: no red, no Today card, no expiry alert, no recipe
priority. The after-opening clock is suspended too.

- **Frozen too late**: a lot whose printed (not estimated) date had already
  passed on the day it was frozen stays `expired`. Freezing does not undo it.
- **Thawed**: out of the freezer, a lot is due within 24 hours (`thawedAt`).
- Every move goes through `StockService::moveTo()` — the location chips and the
  "Congelé" button alike — so none of them can forget `frozenAt`/`thawedAt`.
- Frozen lots come last in FEFO order: they do not expire, they wait.
- The recipe payload marks frozen parts (`frozen`, `pastBest`): the model plans
  the thawing, and the export never calls a frozen date "dépassée".

## Pas de comptes : un code de foyer et des prénoms

Il n'y a ni e-mail, ni mot de passe, ni session. Le foyer est **une porte dont
chaque membre a la clé** — c'est le modèle mental de la maison, pas celui d'un
service en ligne.

- Un **foyer** porte un nom, un code d'accès, et **isole complètement le stock**.
  Deux foyers ne partagent ni inventaire, ni mouvements, ni membres — seule la
  table `Product`, qui ne contient aucune quantité, leur est commune.
- Un **membre** est un simple prénom. Il ne donne aucun droit : il sert à savoir
  qui a enregistré ou consommé un produit.

Le **code d'accès** fait 20 caractères tirés d'un alphabet sans ambiguïté visuelle
— ni `O`/`0`, ni `I`/`1`, ni `B`/`8` — soit près de 100 bits d'aléa, formatés
`K7M2-9QXR-4TVC-8NHD-3JPC` pour être dictés au téléphone. Il est stocké **haché en
SHA-256** : une fuite de la base n'ouvrirait aucun foyer, et le serveur lui-même est
incapable de le réafficher. Il n'apparaît en clair qu'à la création et à la
régénération ; c'est l'application qui le conserve, pour permettre de le repartager.

> Pourquoi SHA-256 et non bcrypt ? Un hachage lent protège un mot de passe humain,
> court et devinable. Ici le secret est tiré au hasard sur 100 bits : le deviner est
> hors d'atteinte, et un hachage rapide permet en prime de retrouver un foyer par
> son code en une lecture indexée.

L'application transmet trois en-têtes, `X-Household`, `X-Household-Key` et
`X-Member`. Deux garanties sont apportées, et elles le sont **en un seul endroit**,
`RequestContext`, couvert par `RequestContextTest` :

- **authentification** — sans le code, aucune donnée n'est lisible ni modifiable.
  L'identifiant du foyer ne suffit pas : il n'est pas un secret, il circule dans
  toutes les réponses de l'API ;
- **isolation** — un foyer ne peut jamais lire ni modifier le stock d'un autre, et
  un membre ne peut pas signer un mouvement dans un foyer auquel il n'appartient pas.

Il n'existe **aucune route qui énumère les foyers** : on rejoint un foyer par son
code, jamais en le choisissant dans une liste. La création et l'adhésion, seuls
points d'entrée ouverts sans code, sont limitées en débit par adresse IP.

Les trois routes qui appellent un modèle — quota gratuit ou clé payante — sont
plafonnées à la fois **par foyer et par adresse IP** : `POST /recipes/suggest`
et `POST /dinner` à 30 appels par heure ensemble, `POST /grocery-returns/receipt` à 10 par heure. Le plafond par
adresse compte : créer un foyer étant public, un plafond par foyer seul se
contournerait en en créant d'autres. L'action porte l'attribut `#[ModelCall]` ;
`ModelCallThrottleListener` authentifie le foyer **avant** de consommer quoi que ce
soit — un appelant sans code reçoit son 400, 401 ou 404 et n'entame aucun plafond —
puis répond `429` avec `{"error": "Trop de demandes en peu de temps. Réessayez dans
quelques minutes."}`, message que l'application affiche tel quel. La lecture d'un
ticket, elle, refuse aussi un appelant non authentifié avant de lire son corps, et
compte les photos comme elle borne leur taille avant d'en décoder une seule.

Un foyer dépourvu de code — antérieur à cette version — est **refusé**, jamais
laissé passer. `php bin/console app:households:issue-keys` lui en délivre un et
l'affiche ; c'est le seul instant où il est lisible.

## Un produit n'est pas qu'un nom

Des pommes de terre en conserve sont déjà pelées et cuites. Tant que le générateur
de recettes ne recevait que le libellé, il répondait « Épluchez les pommes de terre ».

Chaque `Product` porte donc une liste de **traits** — `canned`, `frozen`, `peeled`,
`precooked`… Ils sont déduits du libellé et de la catégorie à la création
(`ProductTraitDetector`), puis corrigeables d'un geste dans l'application.

Chaque trait porte sa propre consigne, dans `App\Enum\ProductTrait` :

```
canned (En conserve) : déjà cuit, pelé et paré — ne demande ni épluchage,
                       ni parage, ni cuisson longue.
```

Le glossaire envoyé au modèle est construit depuis l'enum : ajouter un trait suffit
à l'enseigner au générateur, sans toucher au prompt.

### La forme, quatrième axe

Un trait dit ce qu'on a **fait** à l'aliment ; il ne dit pas la **forme** qu'il a. Le
générateur a écrit une recette d'escalopes avec du blanc de poulet en tranches :
les deux portaient la clé `blanc-de-poulet` et le même libellé, et c'est pourtant
la forme qui décide de la cuisson — une escalope se saisit trois minutes par face,
un blanc entier en cuit vingt.

`App\Enum\FoodCut` porte donc onze découpes — `escalope`, `strips`, `slices`,
`ground`… — chacune avec sa consigne de cuisson, et **elle fait partie de
l'identité de la variante** : « Blanc de poulet (escalopes) » et « Blanc de poulet
(émincé) » sont deux clés, deux lignes d'inventaire, deux stocks.

Trois mécanismes la renseignent, du plus automatique au plus humain :

1. **`FoodCutDetector`** la déduit du libellé — « Escalopes de poulet » arrive
   pré-cochée ;
2. **`FoodCutLexicon`** dit, par famille d'aliment, quelles découpes sont
   plausibles. L'écran d'ajout ne pose donc la question **que lorsqu'elle change
   une recette** : quatre puces pour un blanc de poulet, aucune pour une farine ;
3. **la fiche recette** : quand la découpe est inconnue, le modèle déclare celle
   qu'il a supposée (`assumedCut`), l'écran l'affiche — « Forme supposée : pavé /
   côte — corriger » — et un appui l'enregistre sur la variante, définitivement.

When nobody chose a cut, `CutSuggester` fills it in this order: the label's own
words, then the cut the household confirmed for the same food (only if there is
exactly one), then `whole` for fresh fruit and vegetables. `/products/profile`
returns that suggestion (`suggestedCut`), so the chip shown is the cut saved.

An unknown cut is **asked** only for meat and fish (`cutMatters`), where the
cut decides the cooking technique. Elsewhere a known cut is shown and can be
changed, but an unknown one stays silent: on the real stock, asking everywhere
meant asking whether "Pommes noisettes" were whole apples.

- **Putting groceries away**: each line shows its cut, and asks for it on meat
  and fish — the product is in hand, it costs one tap.
- **Catch-up list**: `GET /inventory/cut-queue` lists the in-stock meat and
  fish whose cut is unknown; Today links to "Préciser les formes".
- **Guesses**: `AssumedCutFilter` drops an `assumedCut` on a line whose cut is
  known, or one the food cannot take.
- **Collisions**: a cut that makes a food identical to an existing one is
  refused with `code: variant_collision`; resent with `mergeIfExists`, the lots
  join the existing food. Two stocks are never merged silently.

`php bin/console app:variants:detect-cut --dry-run` reprend le parc existant et
absorbe l'ancien trait `sliced`, qui disait qu'on avait coupé sans jamais dire en
quoi. À passer en lecture seule d'abord, et à lire ligne à ligne.

### La saison et la date du jour

Le générateur ne recevait aucune date : il lisait `useBy: 2026-08-06` sans savoir
si c'était demain. Le payload porte désormais `today`, `season` et
`seasonalProduce` (`SeasonalContext`, `SeasonalProduceCalendar`) — de quoi situer
les échéances, adapter le registre des plats, et ne jamais faire acheter une
fraise en décembre.

Un garde-fou explicite prime sur tout cela : **l'inventaire l'emporte toujours sur
la saison.** Une courge encore en stock en juillet se cuisine ; la saison oriente
le choix et les courses, jamais le gaspillage.

### Les équipements

`App\Enum\Equipment` — plaque, four, micro-ondes, mixeur, autocuiseur, air fryer,
**barbecue, plancha, robot cuiseur**. Comme les traits et les découpes, chacun
porte la consigne transmise au modèle : ce qu'il permet, ce qu'il interdit, son
temps de chauffe. Seuls les équipements réellement cochés entrent dans le prompt.

La détection reste volontairement conservatrice. `boîte` seul n'est pas une conserve
(une « boîte de 6 œufs » n'en est pas une), `sucre` seul n'est pas un produit sucré,
et la frontière de mot autour de `cuit` évite de déclarer un biscuit « déjà cuit ».
Un faux positif égarerait le générateur aussi sûrement qu'une absence d'information.

Pour compléter les produits enregistrés avant cette fonctionnalité :

```bash
php bin/console app:products:detect-traits --dry-run   # aperçu
php bin/console app:products:detect-traits             # application
```

## L'IA ne modifie jamais l'inventaire

Le générateur de recettes reçoit un inventaire **structuré** (clé stable, quantité,
unité, état du produit, urgence de péremption, fiabilité de la quantité), pas une
liste de noms. Il renvoie une `stockConsumptionProposal`.

Cette proposition est **revalidée intégralement côté serveur** avant toute écriture :
clé inexistante, unité incompatible ou quantité invalide sont rejetées. L'utilisateur
confirme ensuite explicitement dans l'application, puis seulement le stock est déduit.

### Les quantités réellement utilisées

La recette dit 250 g de crème ; on en a mis 180, ou 300. Chaque ligne de la
proposition est donc **modifiable avant la déduction**, et une ligne ramenée à zéro
n'est pas déduite du tout. Retirer systématiquement la quantité annoncée ferait
mentir le stock à chaque repas — or c'est le stock qui pilote ensuite les alertes,
les propositions suivantes, et donc tout le reste.

Le serveur n'a rien eu à changer : il validait déjà une proposition arbitraire,
plutôt que de faire confiance à celle qu'il avait lui-même renvoyée.

### Les épices, déduites par dose

Une recette v2 porte ses épices (`spices`) en pincées et en cuillères. À la
confirmation, chaque entrée dont la `key` désigne une épice du foyer est déduite par
FEFO, avec un mouvement de consommation « Recette : … » comme le reste. La dose est
convertie par une table tenue par le code (`SpiceDoseTable`) : pincée 0,3 g / 0,3 ml,
cuillère à café 2,5 g / 5 ml, cuillère à soupe 7,5 g / 15 ml ; un pot compté à la
pièce vaut 40 g. Le serveur le fait depuis le document, pour l'ancienne application
comme pour la nouvelle.

Trois règles (`SpiceConsumptionPlanner`) :

- **une épice ne bloque jamais tant que le pot n'est pas vide** : quand la dose
  dépasse ce qui reste (lu sous verrou), elle est plafonnée au reste ; vide ou sans
  lot, elle donne une ligne à zéro. Le tout ou rien ne vaut que pour les autres
  aliments. Cette règle parle de la quantité, pas des exclusions : un pot que les
  exclusions du foyer refusent bloque la confirmation, plein ou vide ;
- **la même règle pour une ligne de `stockConsumptionProposal` qui vise une épice**
  (recette v1, ancienne application) ;
- **une épice n'est jamais déduite deux fois** : présente dans `spices` et dans la
  proposition, seule la dose de `spices` compte.

La réponse porte une ligne par épice, avec les clés d'une ligne ordinaire (que
l'ancienne application lit), un `shortfall` toujours nul et `spiceLevelAfter`, le
niveau du pot après coup. Les doses entrent dans l'empreinte de la clé d'opération :
la même clé rejouée avec un autre document est refusée. Le plan de préparation suit
la même règle : une épice entamée ne met pas la recette « à acheter », une épice vide
est signalée sans changer le statut. Là encore, il s'agit de la quantité : les exclusions
jugent un pot vide comme un pot plein.

Sur le téléphone, un pot d'épice se lit à son **niveau** (jauge de cinq segments, « Niveau :
Moitié »), jamais en grammes ; la fiche propose cinq puces pour le réajuster d'un appui, et la
saisie d'un libellé reconnu comme épice remplace le champ quantité par ces puces (« Plein » par
défaut). La fiche d'une recette v2 a une section « Épices du plat » (dose, moment, geste, niveau,
substitut du stock, associations) et le mode cuisine affiche la dose et le geste à l'étape où
l'épice entre (`mobile/src/spices/spiceDisplay.ts`).

### Les épices : un niveau, pas un poids

Personne ne pèse son cumin : on regarde le pot. Un pot d'épice se lit donc à son **niveau**,
calculé par `SpiceLevel` sur ce qui existe déjà, `reste / initial` du lot (ou de tous les lots
du même aliment), sans aucun champ enregistré en plus. Six libellés, du plus plein au plus vide :

| Libellé | Reste du pot (`reste / initial`) |
| --- | --- |
| Plein | 87,5 % et plus |
| Trois quarts | de 62,5 % à moins de 87,5 % |
| Moitié | de 37,5 % à moins de 62,5 % |
| Un quart | de 17,5 % à moins de 37,5 % |
| Presque vide | plus de 0 %, moins de 17,5 % |
| Vide | rien |

Réajuster un pot choisit un niveau parmi les cinq premiers (« Vide » n'en fait pas partie :
un pot vide se termine, il ne se règle pas) ; le niveau choisi fixe la part de la quantité
**initiale** qui reste. Une dose déduite à la confirmation fait descendre le niveau d'elle-même.

Deux choses que **le code** dit des épices, au moment où il les calcule, sans jamais le demander au modèle :

- **`spiceShelf`**, ce que le modèle voit de l'étagère : une entrée par épice non vide
  (`key`, `ingredient`, `level`, `lastUsedDaysAgo`, jours depuis la dernière recette qui
  l'a employée, 180 jours au plus), pour qu'il pense à une épice oubliée. Les épices sortent
  de `inventory` : un fait n'est dit qu'une fois. Une `key` de `spices` n'est gardée que si elle
  est sur l'étagère ou parmi les épices de l'inventaire ;
- **`spiceAdvice`**, ce que le plan d'une recette dit de chacune de ses épices (`plan.spiceAdvice`,
  `SpiceAdvisor`) : en stock ou non, son niveau, ses associations (`pairsWith`) et, quand elle
  manque ou est vide, une épice du stock qui peut la remplacer (`substitute`), jamais une épice
  que les exclusions du foyer écartent. Rien n'est enregistré : l'avis est recalculé à chaque ouverture.

### Imposer un aliment

On peut désigner **un** aliment de l'inventaire que les trois recettes devront
utiliser — la botte de radis, le reste de crème. C'est facultatif : demander des
recettes sans rien imposer reste le cas courant.

Comme pour les exclusions, la consigne au modèle ne suffit pas : il en propose deux
sur trois qui l'utilisent, et la troisième arrive quand même. `RequiredIngredientFilter`
écarte donc les recettes qui ne l'emploient pas, avec leur motif, et le critère est
la **clé** de la variante — une recette qui ouvre une boîte de tomates ne vide pas
la barquette de tomates fraîches qu'on voulait écouler.

Côté écran, la sélection est **repliée** derrière une seule ligne. La première
version affichait une puce par ingrédient, comme pour le type de repas ou les
équipements — sauf que ces listes-là comptent cinq entrées courtes, et l'inventaire
d'un vrai foyer en compte 115 aux noms de fiches Open Food Facts. Chaque puce
prenait toute la largeur : il fallait **huit balayages** pour atteindre « Proposer
3 recettes ». Un réglage facultatif ne doit pas enterrer l'action principale de
l'écran qui le porte.

## Le plat du soir

L'application s'ouvre sur le dîner, pas sur une liste de tâches. Un appel au modèle, à la demande,
donne jusqu'à trois recettes pour le foyer : la première est proposée, les autres sont « une autre
idée ». Elles sont gardées sur le serveur (table `dinner`, une ligne par foyer) et servies à
tous les téléphones, sans nouvel appel.

- **Qui la déclenche.** Une personne, en touchant « Chercher une idée » ou « Une idée quand même ».
  **Ouvrir l'application n'appelle jamais le modèle** : le quota est petit, et payant dès que la
  facturation est activée chez le fournisseur. Un test le vérifie (`tonight.test.mjs`).
- **Un seul appel, même à deux.** `DinnerRepository::claim()` prend la préparation en une seule
  instruction SQL ; l'autre téléphone attend le même résultat. Une préparation abandonnée se
  reprend après trois minutes.
- **Jamais un plat devenu impossible.** Le verdict n'est pas gardé : à chaque lecture, stock et
  exclusions sont revérifiés, et une idée qui ne peut plus se cuisiner disparaît.
- **Le dîner fait, plus rien n'est proposé** : la confirmation d'une recette du soir, ou de
  n'importe laquelle après 17 h, clôt la soirée. Un dîner prévu dans le plan passe devant l'idée.
- **La raison d'un échec** n'est montrée que si elle s'adresse au foyer (« toutes écartées »),
  jamais un message d'exploitation.

## Enregistrer une recette

Une proposition qui plaisait était perdue en quittant l'écran : elle ne vivait que
dans la mémoire de l'application. Elle est désormais conservée **côté serveur**,
comme le stock — tout le foyer y accède, et changer de téléphone ne l'efface pas.

La recette est stockée en JSON, ce qui n'est pas de la paresse : c'est un document
dont aucune partie n'est jamais interrogée séparément, et le normaliser en tables
coûterait cinq jointures sans autoriser une seule requête qu'on veuille écrire. Ce
que la base garantit, c'est **l'unicité** — un index sur l'empreinte du contenu, par
foyer. Appuyer deux fois sur « Enregistrer », ou revenir sur la même proposition le
lendemain, ne crée pas de doublon, y compris depuis deux téléphones au même instant.

Ce que le serveur accepte de conserver est en revanche filtré à l'entrée
(`RecipeNormalizer`) : c'est du JSON venu du client, qui sera ensuite renvoyé à tous
les membres du foyer. Les lignes de déduction inexploitables — sans clé, sans unité
connue, sans quantité — sont retirées à l'enregistrement plutôt que découvertes six
mois plus tard, au moment où l'utilisateur appuie sur « retirer du stock ».

Le même passage vérifie la structure d'une recette v2 (`stepDetails`, `spices`, voir
« Format de recette v2 et compatibilité ») et enregistre `schemaVersion` 2 ; une recette
enregistrée avant ce format n'est jamais réécrite.

### Bringing a recipe back from another assistant

The export (`/recipes/prompt`) and the "Modifier avec un autre assistant" button
on any recipe (`/recipes/modification-prompt`) ask the other assistant to end
each recipe with an **import block**: one JSON object in exactly the shape
`RecipeNormalizer` keeps (`RecipeImportFormat`), with the stock's keys copied
from the data. The user pastes the answer — whole, or one recipe — into
"Importer une recette"; `/recipes/import` reads it and writes nothing.

- **Finding the blocks** (`RecipeBlockExtractor`): balanced JSON anywhere in the
  text, fenced or not. A stray brace in the prose cannot hide the blocks after
  it, the prompt's own example and data are never read as recipes, and a cut or
  malformed block is reported by name — never repaired.
- **Tying lines to the stock** (`ImportedLineResolver`): a known key is kept; a
  missing key is found only by the exact culinary label of one food in stock
  ("Tomates" never falls back on canned tomatoes). A deduction line that cannot
  be tied, or whose unit is not the food's family, is **dropped and said** —
  kept, it would make "Retirer du stock" fail for the whole recipe.
- **The v2 structure** (`stepDetails`, `spices`) is read from the block when it is
  there and checked like any recipe (see « Format de recette v2 et compatibilité »); a
  block written before the format, with steps as plain texts, still imports as a recipe
  without structure, read in the written order.
- **What is checked again**, and only this, as the prompts state: the
  household's exclusions (a recipe breaking one is refused, judged on the real
  label of every food it names by key) and what the stock can supply. The
  required food, composition, time and equipment are left to the assistant.

Keeping the chosen recipe goes through `POST /recipes/saved`, like any
proposal: it is then visible to the whole household, planned again on each
opening, and cooked through the usual confirmation. A modified version is a new
recipe; the original stays.

## Format de recette v2 et compatibilité

Une recette sait désormais dire **comment** elle se cuisine, pas seulement ce qu'elle
contient : combien de temps dure chaque étape, si l'on doit rester devant, ce qui doit
être fini avant, et quelles épices entrent à quel moment. Le modèle écrit chaque étape
**une seule fois**, comme un objet ; l'API sert ensuite la recette sous trois clés
(`RecipeStructure`) :

- `steps` : la liste des **textes** des étapes, exactement comme avant ;
- `stepDetails` : une entrée par étape, **alignée par position** sur `steps` et sans le
  texte ;
- `spices` : les épices du plat.

Une recette enregistrée en v2 porte `schemaVersion` 2 (`RecipeNormalizer`). Le
JSON stocké n'est jamais migré : ce numéro dit seulement selon quelle forme il a été écrit.

### Une entrée de `stepDetails`

| Champ | Valeurs acceptées |
| --- | --- |
| `minutes` | nombre, de 0 à 1 440 |
| `attention` | `active` (le cuisinier est occupé) ou `passive` (cela cuit seul) ; une étape `passive` dure plus de 0 minute |
| `after` | numéros (à partir de 1) des étapes qui doivent être finies avant celle-ci : jamais elle-même, jamais hors de la recette, jamais de cycle |
| `equipment` | `none`, `oven`, `microwave` ou `blender` |
| `ovenTemperature` | entier de 30 à 300 °C ; 0 quand la température n'est pas dite ou que l'étape n'utilise pas le four |

Ces règles sont **vérifiées par le code**, pas crues : une seule entrée invalide fait
abandonner **toute** la structure (`stepDetails: []`), jamais la recette, qui reste lisible dans
l'ordre écrit. Une recette contient au plus 40 étapes.

### Une entrée de `spices`

| Champ | Contenu |
| --- | --- |
| `label`, `key` | le nom, et la clé de l'épice du foyer (vide quand le foyer ne l'a pas) |
| `amount`, `measure` | la dose, par quarts, de 0,25 à 6 ; `measure` vaut `pinch`, `teaspoon` ou `tablespoon` |
| `step` | le numéro (à partir de 1) de l'étape où l'épice entre, 0 si on ne le sait pas |
| `technique` | `toast_dry` (torréfier à sec), `bloom_in_fat` (faire revenir dans la graisse), `simmer_in` (mijoter dedans), `stir_in_off_heat` (ajouter hors du feu), `sprinkle_to_serve` (saupoudrer au service) ou `rub_or_marinate` (frotter ou mariner) |
| `how` | le geste, en une phrase de 160 caractères au plus |

Une épice dont la `measure` ou la `technique` est inconnue est écartée ; une recette en
porte au plus 15. Une `key` qui ne désigne ni une épice de l'étagère ni une épice de
l'inventaire est remise à vide : le téléphone ne cherchera pas un pot qui n'existe pas.

### Compatibilité

- **`steps` reste une liste de textes.** L'application déjà installée la lit telle
  quelle ; `stepDetails` et `spices` sont des clés **en plus**, qu'elle ignore.
- **Une recette v1 n'est jamais réécrite.** Celles enregistrées avant ce format n'ont
  que des textes, gardent leur `schemaVersion` 1, et se lisent dans l'ordre écrit. Les
  réenregistrer retrouve la même ligne : l'empreinte d'une recette sans structure ni épice
  est calculée comme avant, sans les deux clés vides.
- **Un ancien bloc d'import s'importe toujours.** Un bloc dont les étapes sont des textes
  seuls (donné par un assistant avant ce format, ou collé depuis une vieille conversation)
  est accepté ; il donne une recette sans structure. Pour qu'elle en ait une, on la
  fait modifier avec un autre assistant (« Modifier avec un autre assistant »), puis on
  la réimporte.
- **Une structure invalide n'efface rien** : voir plus haut, la recette est lue dans l'ordre écrit.
- **Un téléphone resté sur l'ancienne version de l'application** continue de tout faire :
  générer une recette, ouvrir une recette enregistrée, la cuisiner, l'enregistrer,
  importer un bloc, confirmer. Les nouvelles clés sont ignorées, une épice y apparaît en
  quantité estimée au lieu d'un niveau, et il n'y a ni minuteur ni frise. Rien ne
  casse, et la déduction des épices se fait côté serveur, donc aussi pour lui.

Aucune migration de base de données n'accompagne ce format : le JSON des recettes reçoit
simplement des clés de plus, et les niveaux d'épice se calculent à la lecture.

## La frise : qui fait quoi, et quand

La frise répond à « dans quel ordre, et pour finir à quelle heure ? ». Elle est
**calculée par le code** (`mobile/src/timeline/schedule.ts`) à partir de `stepDetails`, de
ce qui est déjà coché et de l'heure : le modèle ne la produit jamais, et ouvrir une recette
n'appelle aucun modèle. Elle est recalculée à chaque coche, à chaque fin de minuteur et au
moins toutes les 30 secondes.

Les règles :

- **un seul cuisinier** : deux étapes `active` ne se chevauchent jamais ;
- **les étapes passives se font en parallèle** de n'importe quelle autre : pendant que
  le riz cuit, on coupe les légumes ;
- **les dépendances (`after`) sont respectées** : une étape ne commence pas avant que
  celles dont elle dépend soient finies ;
- **le four** n'est partagé qu'à la même température ; le micro-ondes et le mixeur servent
  à une étape à la fois ;
- **le but** est le temps total le plus court (on commence par le chemin le plus long), à
  égalité l'ordre écrit ;
- **la synchronisation** : toute étape qui a du jeu est décalée au plus tard, sans dépasser
  la fin ni ses suivantes. Un accompagnement finit avec le plat au lieu d'attendre dans l'assiette ;
- **une recette sans structure** (v1, ou structure invalide) ne perd rien : la frise suit
  l'ordre écrit, les durées sont lues dans les textes, et l'écran le dit en une phrase.

L'heure de début d'une étape est celle que la session de cuisine a notée, jamais recalculée :
un retard décale la suite, il ne réécrit pas le passé.

En cuisine, l'écran ne montre **qu'une chose à la fois** (`mobile/src/timeline/stove.ts`) :

- l'étape du moment, avec un seul geste à faire : « C'est fait », ou « Lancer 15 min » pour
  ce qui cuit seul. Le début de la suivante est noté sans rien demander ;
- à côté, ce qui cuit seul et doit partir maintenant (le four, pendant qu'on épluche) ;
- quand tout le reste cuit, « Mettez la table », avec ce qui vient ensuite et son heure ;
- quand un minuteur sonne, il passe devant, avec l'étape qui l'attendait ;
- après la dernière étape, « À table ! » : les quantités vraiment utilisées, puis les placards
  sont à jour. La clé de ce geste vit dans la session : le refaire ne retire rien deux fois.

« Tout voir » donne la frise entière et toutes les étapes, à cocher ou décocher. Une session
de plus de 18 heures est oubliée : le même plat, un autre jour, repart de zéro.

## Les minuteurs

Un minuteur est un **fait enregistré** : son échéance. Ce qui reste se calcule depuis
cette échéance et l'heure, jamais depuis un décompte tenu par un écran. Il n'y a **aucun
serveur** : les minuteurs vivent sur le téléphone (clé `timers.v1`), survivent à
l'application tuée et ne se partagent pas entre membres du foyer.

La sonnerie est une **notification locale programmée à l'échéance**, donc tenue par
Android et non par l'application :

- l'identifiant de chaque notification commence par le préfixe `timer:`, et toute annulation
  vise un identifiant qui commence ainsi : elle ne touche jamais aux alertes de péremption ;
- les notifications ont leur propre canal Android, le canal `kitchen-timer`, à importance
  maximale, avec vibration, visible téléphone verrouillé. Il est déclaré comme une **alarme** :
  il sonne au volume des alarmes, même quand le téléphone est en vibreur ;
- pour sonner **à l'heure exacte**, Android doit autoriser les alarmes exactes.
  `mobile/app.json` déclare `android.permission.USE_EXACT_ALARM` (accordée à l'installation,
  non retirable à partir d'Android 13) et `android.permission.SCHEDULE_EXACT_ALARM` (Android 12
  et 12L, où la personne peut la retirer dans les réglages : la notification peut alors
  arriver en retard, ce que l'application ne peut pas vérifier). Avant Android 12, aucune
  permission n'est nécessaire. `RECORD_AUDIO` est déclarée depuis avant les minuteurs et reste
  sans usage connu.

**Si une autorisation est refusée**, rien ne casse : si la personne refuse les
notifications, aucune notification n'est programmée, le minuteur reste visible et utilisable
à l'écran, et un bandeau dit que les minuteurs ne sonneront pas application fermée ; si les
alarmes exactes sont retirées, le bandeau prévient que la sonnerie peut arriver en retard.
Tant que l'autorisation n'est pas refusée pour de bon, l'application la redemande au
lancement du premier minuteur.

## Les exclusions alimentaires sont vérifiées, pas demandées

Écrire « ne propose aucune recette avec des arachides » dans la consigne du modèle
n'est pas une garantie : rien ne l'oblige à la suivre, et il suffit qu'il l'ignore une
fois. Une allergie ne se demande pas poliment, elle se vérifie.

L'exclusion est donc appliquée **deux fois**, et cette redondance est délibérée :

- **en amont** — un aliment exclu ne figure pas dans l'inventaire transmis au modèle.
  Le meilleur moyen qu'une recette ne propose pas un allergène est qu'il ne lui soit
  jamais montré ;
- **en aval** — chaque recette renvoyée est relue : titre, résumé, ingrédients,
  ingrédients à acheter, substitutions, **chaque étape**, les épices (nom et geste)
  et la proposition de consommation. Une recette qui touche un aliment exclu est **écartée**, pas annotée.
  Afficher « attention, contient des arachides » reviendrait à déléguer la
  vérification à celui qui lit.

Le contrôle en aval lit aussi ce que la structure d'une recette v2 ajoute : le nom et le
geste (`how`) de chaque épice de `spices`, comme le texte de chaque étape ; `stepDetails`
ne porte que des nombres et des mots d'une liste fermée, il n'a rien à relire. Le niveau d'un
pot et les conseils d'épices (`spiceShelf`, `spiceAdvice`) viennent du code : un
substitut proposé n'est jamais une épice que les exclusions du foyer écartent.

Un troisième contrôle a lieu **à la confirmation** : une proposition ancienne, reçue
avant qu'une allergie ne soit déclarée, ne peut pas déduire un aliment exclu. Le pot
d'une épice y est contrôlé par sa clé, comme tout autre aliment : sa fiche (allergie stricte) et
son vrai libellé, pas seulement le nom que la recette lui donne. En allergie stricte, un
pot saisi à la main, de composition inconnue, donne donc « sécurité non vérifiable » et
bloque la confirmation. Une clé qui ne désigne aucune épice du foyer reste ignorée.

Un allergène ne se nomme presque jamais par son nom — personne n'écrit « arachide »
dans une recette, on y lit « beurre de cacahuète » ou « satay ». `App\Enum\Allergen`
fait cette traduction pour les 14 allergènes réglementaires et quelques régimes, et
c'est elle qui fait tout le travail.

Le nom de la famille est cherché lui aussi : « fruits de mer », lu dans une recette, est
trouvé par l'exclusion crustacés comme par l'exclusion mollusques. Un mot qui nomme un
régime n'est pas un aliment : « végétarien » n'est pas de la viande.

Deux pièges symétriques, tous deux couverts par des contre-exemples testés un par un :

| Le contrôle doit trouver | Le contrôle ne doit PAS trouver |
| --- | --- |
| « beurre de cacahuète » → arachide | « lait de coco » → lait |
| « satay » → arachide | « farine de riz » → gluten |
| « semoule » → gluten | « pain **sans** gluten » → gluten |
| « moules marinières » → mollusque | « moule à gâteau » → mollusque |
| « noix de cajou » → fruits à coque | « noix de coco », « noix de muscade » |
| « vin blanc » → alcool | « vinaigre de vin » → alcool |
| « lait **sans** lactose » → lait | « riz **au lieu de** pâtes » → poisson |
| « jambon **sans** couenne » → porc | « œuf **à la coque** » → mollusque |
| « brie », « penne » → lait, gluten | « nouilles de riz » → gluten |
| « brandade de morue » → poisson | « gratin végétarien » → viande |
| « risotto aux fruits de mer » → crustacé, mollusque | « salami de dinde » → porc |

« sans X » n'excuse le mot qui précède que si X nomme **toute la famille** :
« pain sans gluten » est accepté, mais « lait sans lactose » reste du lait, car le
lactose n'est qu'un composant du lait. Un « sans » suivi d'un simple membre retire
seulement la mention niée : « brownie sans beurre » ne cite pas de beurre. Le foyer qui
a lui-même saisi « lactose » accepte en revanche le lait sans lactose.

Une exclusion saisie à la main agit **en entier**. Elle est découpée (« et », « ou »,
virgule, point-virgule, « / », « + », « & »), les mots d'introduction (« allergie aux »,
« sans ») sont ignorés, et chaque famille nommée s'applique : « poisson et crustacés »
exclut les deux, pour les recettes comme pour les fiches produit. Un nom précis n'ajoute
pas une famille qu'il ne vise pas : « lait de soja » exclut le soja, pas le lait.

L'aliment tapé reste exclu même s'il est une exception de la famille : la ligne « noix de
coco » du tableau vaut pour l'exclusion « fruits à coque » ; le foyer qui saisit « noix de
coco » exclut la noix de coco, et les fruits à coque avec elle.

Un terme que le dictionnaire ne connaît pas est cherché sans synonyme, mais le pluriel est
toléré dans les deux sens pour un mot de plus de quatre lettres : « fraises » trouve
« coulis de fraise », et « fraise » trouve « tarte aux fraises ». Un mot réservé à sa forme
exacte la garde : « moules » ne trouve pas « moule à gâteau ».

Le faux négatif met quelqu'un en danger ; le faux positif rend le contrôle
inutilisable, donc pousse à le désactiver — ce qui revient au premier cas.

Les recettes écartées sont **annoncées** à l'utilisateur, avec le terme trouvé et
l'endroit où il l'a été : une proposition qui disparaît sans explication ressemble à
une panne, alors que c'est le contrôle qui a fonctionné.

Chaque exclusion a une sévérité : **Allergie stricte**, **Régime** ou **Préférence**.
Seule l'Allergie stricte fait en plus refuser un produit dont la composition est
inconnue. Un ajout (pastille ou saisie libre) d'un libellé déjà présent, posé par
exemple sur un autre téléphone, garde donc la sévérité la plus stricte des deux, et
l'écran le dit : un ajout en Préférence ne retire jamais en silence une allergie.
Changer la sévérité d'une exclusion affichée, en revanche, la remplace, y compris à
la baisse : c'est un choix explicite.

## Une confirmation de recette ne peut pas déduire deux fois

Le mobile confirmait une recette avec son seul nom. Une réponse réseau perdue, suivie
d'une nouvelle tentative, déduisait donc **deux fois** — et rien dans la requête ne
permettait au serveur de reconnaître qu'il s'agissait du même geste.

Chaque confirmation porte désormais une **clé d'opération** choisie par l'application,
et `stock_operation` la rend unique par foyer. Quatre garanties en découlent :

1. **Idempotence** — rejouer la même clé ne réécrit rien : le serveur relit la réponse
   figée de la première exécution et le dit (`replayed: true`).
2. **Atomicité** — les lots candidats sont verrouillés, FEFO est recalculé **à
   l'intérieur** de la transaction, et un plan devenu incomplet n'écrit **rien du
   tout**. Auparavant les plans étaient calculés avant la transaction, et une
   allocation partielle suffisait à déclencher l'écriture. Le serveur répond alors
   `409` avec ce qui reste réellement disponible.
3. **Honnêteté** — deux lignes du même ingrédient sont fusionnées avant planification.
   Sans cela, chacune réservait le même lot, et le plafonnement silencieux faisait
   annoncer une quantité qui n'avait pas été retirée.
4. **Traçabilité** — tous les mouvements d'une même recette partagent l'identifiant de
   l'opération : le journal se lit geste par geste.

`StockService::transactional()` remonte la frontière transactionnelle au niveau de
l'opération complète : un service bas niveau ne décide plus seul de quand écrire.

## Archiver plutôt que supprimer

Supprimer un lot effaçait ses mouvements en cascade — le journal disparaissait
précisément dans le cas où il aurait servi : « qui a retiré ce lot, et que restait-il
dessus ? ».

`DELETE /stock-items/{id}` **archive** donc : la ligne quitte l'inventaire, et
l'historique demeure. `POST /stock-items/{id}/restore` défait le geste, `GET
/stock-items?archived=1` liste les archives, et le bas de l'onglet Placards y mène
par « Voir ce qui est mis de côté » (`mobile/app/set-aside.tsx`).

**L'archivage ne touche pas à la quantité.** Il l'a fait un temps, et c'était une
contradiction : le geste s'annonçait réversible alors que la restauration ne rendait
qu'un lot vide. Deux règles séparées, chacune raisonnable, se neutralisaient même
complètement — la recherche écarte par défaut les lots vides, si bien qu'un stock
archivé, donc mis à zéro, n'était **listé nulle part** : ni dans l'inventaire, ni
dans les archives. Le geste destructeur reste `POST /stock-items/{id}/discard`,
« Jeter le produit », et c'est le seul.

Le mouvement écrit à l'archivage porte donc un delta nul : rien n'est sorti du stock.
C'est `remainingAfter` qui dit ce que le lot contenait quand on l'a rangé, et
l'interface affiche « — » plutôt qu'un « 0 g » qui se lirait comme une perte.

> Les lots archivés **avant** ce correctif restent à zéro. Leur quantité d'origine
> figure dans le journal, mais la déduire automatiquement reviendrait à deviner :
> `discard()` écrit un mouvement de même nature, et rien ne les distingue avec
> certitude. Ils sont laissés tels quels plutôt que reconstitués à l'aveugle.

### Refaire l'inventaire

Après une absence, le stock enregistré ne ressemble plus à ce qu'il y a chez soi —
ou seulement le frigo. `POST /stock-items/archive-all` — « Vider le stock », sur
l'écran du foyer — range d'un seul geste l'inventaire courant, en entier ou d'un seul
emplacement : chaque lot ni vide ni déjà archivé est archivé exactement comme par
`DELETE /stock-items/{id}`, sous une opération `inventory_reset`. Le motif nomme la
portée — « Inventaire remis à zéro », « Réfrigérateur remis à zéro » — et c'est lui
que le journal du lot affiche. La réponse donne `archivedCount`, le nombre de lots
réellement rangés.

```json
{ "operationKey": "…", "scope": "fridge" }
```

**`scope` est obligatoire** : `all`, `pantry`, `fridge` ou `freezer`, et rien
d'autre. Absent, nul, vide, en majuscules ou inconnu, il donne un 400 sans rien
toucher ni réserver d'opération — la même clé sert aussitôt à la bonne tentative.
Un emplacement *facultatif* aurait fait d'une clé oubliée ou mal nommée (`location`,
le nom du filtre de `GET /stock-items`) une remise à zéro de **tout** le stock :
l'échec le plus coûteux possible, puisque les lots ne reviennent qu'un par un.

C'est un archivage et non une suppression pour la raison ci-dessus, et une de
plus : les taux de consommation du conseiller de courses se calculent sur le
journal. Une remise à zéro qui l'effacerait lui ferait tout réapprendre. Chaque lot
se restaure depuis les archives, **un par un** — il n'existe pas d'annulation
groupée, et l'application ne la promet pas.

Les lots sont verrouillés avant d'être lus, comme pour toute mutation : un lot
qu'un autre téléphone vide — ou sort du frigo — pendant l'attente est relu ainsi,
et laissé. Seuls les lots de l'emplacement visé sont verrouillés : vider le frigo
n'attend pas qu'un autre téléphone ait fini de toucher au placard. Une
confirmation de recette simultanée verrouille ses lots dans un autre ordre ;
PostgreSQL peut alors interrompre l'une des deux (interblocage, erreur 500). Elle
n'a rien écrit ; l'application garde la clé sur une panne réseau, un délai dépassé,
une réponse illisible ou un 502, 503, 504 (le serveur a peut-être écrit), et
l'abandonne sur toute réponse tranchée : le geste se refait aussitôt.

## The grocery return: a basket the server fills, one tap writes

Putting groceries away used to be a form: every scanned line had to be
completed by hand on one long screen (date, place, package), then each line
was written by its own request. Fifteen known products cost fifty taps. The
return is now a draft that the household confirms, in three moves.

**The basket stays on the phone** (`ShoppingSessionContext`, persisted), as
before: it survives a killed app, and nothing on the server has to exist for a
trip that is still in the bags. The scanner, the manual line and the shopping
list ("Ajouter au retour" on the checked lines) all feed it.

**`POST /grocery-returns/resolve` fills what is empty and never overrides
what was given.** For each line it finds the household's food (the scanned
product's variant, else the list line's variant, else the one variant that
matches the typed name in the same unit family and state), then fills the
name, brand, unit, package, place, nature, cut and date in this order of
trust: the household's own last purchase of this very product, the catalogue,
the lexicons, the defaults. Every filled value says where it comes from
(`provenance.storage`, `.package`, `.date`: `given`, `habit`, `catalog`,
`default`, `printed`, `estimated`, `none`), and the screen prints it
("comme d'habitude", "date estimée"). **Every line gets a date**: a printed
one when the person typed it, otherwise an estimate flagged as such, with its
explanation; `estimateExpiration: false` keeps a cleared date cleared. The
place of a food nobody bought before comes from the shelf-life lexicon's
first location for that food (milk: fridge, rice: pantry), so a carton of
milk no longer defaults to the cupboard. Nothing is written.

**A line asks at most one question**, and only when the answer changes what
is written (`GroceryReturnDecider`):

| `decision` | When | What the screen shows |
| --- | --- | --- |
| `unknown_food` | no name at all (an unknown barcode) | the name field |
| `unit_mismatch` | the household counts this food in another unit family | the units of that family |
| `fridge_or_freezer` | a protein headed to the fridge with no habit and no instruction: the freezer stops the clock | two chips |

Everything else is "rangé d'avance": one row per line, expandable. Fresh
produce is never asked for a printed date (it has none), the pantry has
enough slack, and a habit is an answer.

**`POST /grocery-returns/confirm` writes the whole return as one operation**
(`StockOperationType::GroceryReturn`): every lot through the same
`StockIntake` as `POST /stock-items`, the matched shopping-list lines removed
in the same transaction, one `StockMovement` "Retour de courses" per lot
linked to the operation, the purchase habit remembered per food. A replay of
the same key returns the same answer with `replayed: true`. Validation runs
**before** the guard reserves the key: a line at fault answers 422 with every
faulty `lineKey` and its message, nothing is written, and the corrected
return is sent again with the same key at once. Lines still "à préciser" are
not sent; they stay in the basket.

```json
{ "operationKey": "…", "lines": [ { "lineKey": "1", "barcode": "…", "name": "Pâte à tartiner",
  "unit": "g", "quantityPerPackage": 400, "numberOfPackages": 1, "storageLocation": "pantry",
  "estimateExpiration": true, "shoppingListItemId": null, "batches": null } ] }
```

### The receipt: one photo, the whole trip

Since August 2023 a French shop prints the receipt only on request, but the
receipt is still the one artefact that lists the whole trip, with quantities
and weights, for free. `POST /grocery-returns/receipt` takes one to three
photos — multipart `images[]`, or a JSON body `{images: [{mediaType, data}]}`
with the bytes in base64, which is what the app sends: its `fetch` has no
file part to put in a form — JPEG/PNG/WebP, 8 MB each, the type read from
the bytes, and asks the recipe model to **transcribe** them — the same
provider chain as the recipes, with the images attached to the message
(`RecipeGeneratorInterface::generate(..., $images)`: inline parts for Gemini,
image blocks before the text for Claude). The model returns `ReceiptSchema`:
the shop, the date, the total, and one line per printed article with its
label exactly as printed (`rawLabel`), a readable food name (`expandedName`),
whether it is food, the quantity, the package when the line gives it
("6X125G", "0,842 KG") and the line total. It decides nothing.

Each printed label is first looked up in what the household taught
(`ReceiptAlias`: household, shop, label → food, or "not food"). A known label
names its food outright (`variantId` on the line) and the food's habits fill
the rest; an ignored label is set aside; anything else goes through the
resolver with the readable name as its only hint, and a name the resolver
cannot match stays "à préciser". The response is the resolved lines, each
with `receipt: {store, rawLabel, lineTotal}`, and the `ignored` lines. The
image is sent and discarded; nothing is written.

**Learning happens at `confirm`, from a human.** A confirmed line that
carries its `receipt` label teaches the alias for that shop; the `ignored`
list teaches the labels to skip. The model's own guess is never learnt. From
the second trip on, a label the household has confirmed once resolves alone,
and the line asks only what a habit cannot answer.

**The same receipt twice.** Every read leaves a `ReceiptCapture` — the
shop, the date, the total, the line count, folded into a fingerprint; never
the image. A read whose fingerprint was seen in the last sixty days answers
`duplicateOf: {readAt, lineCount}` and the app asks "Ticket déjà lu … l'ajouter
quand même ?" before putting the lines in the basket. Two receipts from the
same shop on the same day with different totals are two receipts.

**What the photo costs, and where it goes.** One read is one request to
the recipe provider with the photo attached — a few seconds, a few thousand
tokens; three receipts a week stay far under the free quotas, and the
per-minute quota is the only realistic refusal, handled by the same chain
and a "Réessayer" button. Under Google's unpaid quota, submitted content may
be used to improve Google's products and read by human reviewers; for a
household in the EEA, Switzerland or the UK, Google's own terms apply the
paid-tier rules to the unpaid quota instead (no use for product improvement,
retention limited to abuse detection). `RECEIPT_PROVIDER` sends the receipts
to another chain than the recipes — `claude` alone, for instance — when that
guarantee must not depend on the household's country; `GEMINI_RECEIPT_MODEL`
picks the Gemini models of that chain (empty: `GEMINI_MODEL`). When no provider
answers, the receipt screen says so and names the scanner and the list, which
need no model.

**Checking it on one's own receipts.** `php bin/console app:receipt:read
photo.jpg [photo-2.jpg]` reads a photo exactly as the app would (habits and
learnt labels of the first household, or `--household=<id>`) and prints each
printed label with the food, quantity, place and date it got, whether the
food was known, and the question it would ask. The last line counts the
questions: the number to watch when tuning the prompt or the lexicons.

Limits, written here rather than suggested by the screen: a faded or
crumpled receipt yields unknown lines, never guessed ones; a weighed item
printed on two rows is read as one line when the weight row follows its
label, which is how French tills print it; a receipt read twice on purpose
is let through once the person said so.

What is deliberately not there: a server-side return shared between members
(the basket is per phone, as before; a hand-off is a later evolution), a bulk
revert (each lot archives on its own, as for "Refaire l'inventaire"), and any
write without a tap — the model never touches the inventory, and neither does
a resolution or a receipt. The dictation and the share intakes described in
`tasks/grocery-return.md` are the next phases; they feed the same basket and
the same routes.

## Démarrer

### Prérequis

Docker, PHP 8.2+ (avec `pdo_pgsql`, `intl`, `zip`, `sodium`), Composer, Node 20+.

### Base de données

```bash
docker compose up -d          # PostgreSQL 16 sur le port 5433
```

### API

```bash
cd backend
composer install
php bin/console doctrine:migrations:migrate
php -S 0.0.0.0:8000 -t public public/index.php
```

### Clé du générateur de recettes

Deux fournisseurs sont branchés, au choix, dans `backend/.env.local` — jamais
versionné, jamais embarqué dans l'application mobile :

```dotenv
# Gratuit, sans carte bancaire : https://aistudio.google.com/apikey
RECIPE_PROVIDER=gemini
GEMINI_API_KEY=AIza...
```

```dotenv
# Payant, propositions de meilleure qualité
RECIPE_PROVIDER=claude
ANTHROPIC_API_KEY=sk-ant-...
```

Sans clé, tout fonctionne sauf le plat du soir et « Mes envies », qui affiche un message
nommant précisément la variable à renseigner.

#### Le secours, quand le quota gratuit tombe

`RECIPE_PROVIDER`, `RECEIPT_PROVIDER` et `GEMINI_MODEL` sont des **listes
ordonnées** : la tentative suivante n'est jouée que si la précédente est saturée,
en panne, trop lente ou ne connaît pas le modèle demandé. Une valeur unique se
comporte exactement comme avant.

Chaque tâche a sa propre chaîne de modèles Gemini : `GEMINI_RECIPE_MODEL` pour
les recettes, `GEMINI_RECEIPT_MODEL` pour la lecture des tickets. Une liste vide
reprend `GEMINI_MODEL`, qui reste le repli commun aux deux tâches.

Chaque tâche a aussi son niveau de réflexion (`generation_config.thinking_level`
de l'API Interactions) : `GEMINI_RECIPE_THINKING` et `GEMINI_RECEIPT_THINKING`
acceptent `minimal`, `low`, `medium`, `high` ou `xhigh` ; vide, le modèle garde
son niveau par défaut. Plus le niveau est haut, plus la réponse est réfléchie et
lente : les tickets restent bas, les recettes un cran au-dessus, sans approcher
le délai par tentative (`MODEL_ATTEMPT_TIMEOUT`, voir « Le temps de réponse »
plus bas) — une réponse coupée par ce délai fait passer au modèle suivant. Un
modèle qui refuse le niveau demandé est rejoué une fois sans niveau plutôt que
perdu.

Les valeurs de `backend/.env`, retenues par le contrôle de chaîne du 19/12/2026
et la décision du même jour pour les tickets (voir plus bas) :

```dotenv
GEMINI_RECIPE_MODEL=gemini-helium,gemini-3.6-flash
GEMINI_RECEIPT_MODEL=gemini-3.6-flash,gemini-3.5-flash-lite
GEMINI_RECIPE_THINKING=medium
GEMINI_RECEIPT_THINKING=low
# Le repli des deux tâches quand leur liste est vide.
GEMINI_MODEL=gemini-3.6-flash,gemini-3.5-flash-lite
```

Une valeur définie chez l'hébergeur (variable d'environnement, sur Render par
exemple) l'emporte toujours sur `backend/.env` et `backend/.env.local` : c'est là
que se règle la production, sans reconstruire l'image.

**Le temps de réponse.** Deux réglages, en secondes, bornent la chaîne.
`MODEL_ATTEMPT_TIMEOUT` est le délai d'une tentative ; `MODEL_CHAIN_BUDGET` est le
budget total d'une demande de recettes ou d'une lecture de ticket. Une tentative
n'est lancée que si elle peut finir dans le budget restant : sinon la chaîne
s'arrête sans l'essayer. Le 503 qui en résulte distingue le quota de la
saturation par le message de la dernière tentative, ajoute « Le temps de réponse
est écoulé avant l'option de secours suivante. » quand c'est le budget qui a
arrêté la chaîne, et renvoie aux recettes enregistrées.

Les valeurs par défaut viennent des latences mesurées par le contrôle de chaîne
du 19/12/2026 : recettes à effort `medium` en 21,1 s (`gemini-helium`) et 30,6 s
(`gemini-3.6-flash`), tickets à effort `low` en 8,1 s (`gemini-3.5-flash-lite`).
45 s par tentative, c'est environ 1,5 fois la plus lente réponse mesurée
(45 / 30,6 ≈ 1,47) ; 90 s au total, c'est deux tentatives complètes, soit les deux
modèles de chaque chaîne par défaut. Ces 90 s laissent 30 s de marge sous les
120 s de `max_execution_time` (`backend/docker/php.ini`) et sous le délai de 120 s
du client mobile : l'incident du 19/12/2026 (trois modèles, 90 s de silence,
requête tuée à 120 s par PHP au lieu du 503) ne peut plus se produire, la chaîne
s'arrête alors en 503 vers 46 s.

```dotenv
MODEL_ATTEMPT_TIMEOUT=45
MODEL_CHAIN_BUDGET=90
```

Limite de Claude : la chaîne ne lance une tentative Claude que si elle peut finir
dans le budget, mais le SDK n'applique aucun délai à l'appel lui-même. Claude
est éteint par défaut. Enfin, `app:model-chain:check` applique le délai par
tentative mais pas le budget total.

C'est ce qui rend le secours gratuit possible : le palier gratuit de Gemini
compte ses quotas **par projet et par modèle** — le corps du 429 le dit lui-même
(`GenerateRequestsPerDayPerProjectPerModel`). Épuiser un modèle n'épuise donc pas
le suivant. Autres valeurs gratuites : `gemini-3.8-flash`, `gemini-3.7-flash`,
`gemini-3.5-flash`, `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`.

Pour ajouter Claude en dernier recours, une fois les modèles gratuits épuisés :

```dotenv
RECIPE_PROVIDER=gemini,claude
ANTHROPIC_API_KEY=sk-ant-...
ANTHROPIC_MODEL=claude-opus-5-5
```

Le modèle de Claude se règle par `ANTHROPIC_MODEL` (valeur par défaut :
`claude-opus-5-5`). Claude reste éteint, donc gratuit, tant que
`ANTHROPIC_API_KEY` est vide.

Un fournisseur sans clé est simplement retiré de la liste : nommer Claude sans
renseigner sa clé ne déclenche donc aucun appel payant, et ne casse rien.

Un modèle inconnu ou retiré par Google (404, ou 400 « not found ») fait passer
au modèle suivant, comme une saturation (429), une panne (5xx) ou un délai
dépassé : la chaîne survit au retrait d'un modèle, et le journal comme le
contrôle de chaîne le nomment (« modèle inconnu »). Ce qui **n'est pas** rejoué
ailleurs : une clé invalide (401, 403) et une requête refusée pour sa forme
(autre 400). Les rejouer sur chaque tentative ne ferait que retarder le seul
message qui aide à corriger.

Quand tout est épuisé, l'API répond **503** (et non le 422 des erreurs de saisie)
avec un message qui distingue le quota du jour — il repart à minuit, heure du
Pacifique — de la limite par minute, puis renvoie vers les recettes enregistrées.

L'appel au modèle est isolé derrière `RecipeGeneratorInterface` : la logique
métier — inventaire structuré, consignes, validation de la proposition de
consommation — est identique quel que soit le fournisseur. En ajouter un
troisième revient à écrire une classe.

#### Contrôle de chaîne

Google renomme, retire et sature ses modèles sans prévenir. Une commande essaie
chaque tentative de chaque chaîne, dans l'ordre, sur un cas d'essai fixe (une
demande de recettes, une photo de ticket) et dit laquelle répond :

```bash
cd backend
php bin/console app:model-chain:check                  # les deux chaînes
php bin/console app:model-chain:check --task=recipes   # ou --task=receipts
```

Elle lit la même configuration que l'API : lancée chez l'hébergeur, elle
contrôle les valeurs de production. Elle affiche un tableau par tâche :

- **Rang**, **Fournisseur**, **Modèle** et **Réflexion** : la tentative essayée et
  son niveau de réflexion ;
- **Résultat** : `a répondu`, `refusé`, ou `non appelé` quand la clé du
  fournisseur manque ;
- **Durée (s)** : le temps de la réponse ou de l'échec ;
- **Schéma** : `conforme` si la réponse respecte le schéma JSON imposé, sinon la
  première erreur ;
- **Cause** : quota, modèle inconnu, paramètre refusé (niveau de réflexion ignoré),
  délai dépassé, clé refusée, indisponible, réponse inexploitable ou requête
  refusée, avec le détail HTTP.

Codes de sortie : **0** quand chaque modèle appelé a répondu conforme, **1** quand
au moins un a échoué ou répondu hors schéma (ou qu'aucun n'a été appelé), **2**
quand `--task` ne vaut ni `recipes` ni `receipts`.

Son coût : une requête par modèle et par tâche à chaque lancement, erreurs
comprises dans le quota gratuit (environ 20 requêtes par jour et 5 par minute
pour les plus gros modèles). Elle se lance après un changement de liste ou une
annonce de Google, pas en boucle.

Relevé du contrôle de chaîne du 19/12/2026, lancé une fois sur les chaînes
candidates (recettes : `gemini-4-hydrogen,gemini-helium,gemini-3.8-flash,gemini-3.6-flash` ;
tickets : `gemini-4-hydrogen,gemini-3.6-flash,gemini-3.5-flash-lite`), niveaux
`medium` pour les recettes et `low` pour les tickets, fournisseurs réduits à
`gemini` et `ANTHROPIC_API_KEY` vide — aucune tentative Claude :

| Tâche | Modèle | Résultat | Durée (s) | Schéma | Cause |
| --- | --- | --- | --- | --- | --- |
| Recettes | `gemini-4-hydrogen` | refusé | 13,2 | — | indisponible — HTTP 503 : gemini-4-hydrogen is currently experiencing high demand, spikes in demand are usually temporary. Please try again later. |
| Recettes | `gemini-helium` | a répondu | 21,1 | conforme | — |
| Recettes | `gemini-3.8-flash` | refusé | 2,1 | — | indisponible — HTTP 503 : gemini-3.8-flash is currently experiencing high demand, spikes in demand are usually temporary. Please try again later. |
| Recettes | `gemini-3.6-flash` | a répondu | 30,6 | conforme | — |
| Tickets | `gemini-4-hydrogen` | refusé | 0,2 | — | indisponible — HTTP 503 : gemini-4-hydrogen is currently experiencing high demand, spikes in demand are usually temporary. Please try again later. |
| Tickets | `gemini-3.6-flash` | refusé | 0,9 | — | indisponible — HTTP 503 : gemini-3.6-flash is currently experiencing high demand, spikes in demand are usually temporary. Please try again later. |
| Tickets | `gemini-3.5-flash-lite` | a répondu | 8,1 | conforme | — |

Pour les recettes, un modèle n'est gardé dans la chaîne par défaut que s'il a
répondu conforme : un 503 de forte demande ne prouve rien, ni pour ni contre.
D'où `gemini-helium,gemini-3.6-flash` pour les recettes. Les tickets font
l'exception décidée le 19/12/2026 : `gemini-3.6-flash,gemini-3.5-flash-lite`
pour les tickets, car `gemini-3.6-flash` lit les tickets en production depuis
des semaines et a répondu conforme au schéma le 19/12/2026 sur les recettes ;
son 503 « forte demande » ci-dessus était une saturation passagère, refusée en
0,9 s, donc sans coût pour l'utilisateur, et `gemini-3.5-flash-lite` prend le
relais. `gemini-4-hydrogen` et `gemini-3.8-flash` restent hors des chaînes par
défaut ; un modèle écarté revient dès qu'un contrôle le montre conforme. Les recettes restent à `medium` : le plus lent a répondu en 30,6 s,
loin du délai de 45 s par tentative. `high` n'a jamais été mesuré : pour l'essayer,
`GEMINI_RECIPE_THINKING=high` puis `php bin/console app:model-chain:check
--task=recipes`, soit une requête par modèle de recettes.

### Application mobile

```bash
cd mobile
npm install
npx expo start          # puis scanner le QR code avec Expo Go
```

En développement, l'adresse de l'API est déduite de celle du bundler Expo :
rien à configurer tant que le téléphone et l'ordinateur sont sur le même Wi-Fi.

## Alertes de péremption

Trois jours avant la date limite, à 9 h, le téléphone prévient de ce qu'il faut
consommer. Toucher l'alerte ouvre directement la fiche de l'aliment.

Les notifications sont **locales** : chaque téléphone programme les siennes à partir
du stock qu'il vient d'afficher, sans jeton d'appareil ni tâche planifiée côté
serveur. Elles fonctionnent donc hors connexion, et chaque membre du foyer autorise
les siennes depuis l'écran du foyer.

Le titre commence par le nom de l'aliment tel que le foyer l'a saisi, et dit ce que
vaut la date : « Yaourts : à manger d'ici mercredi », « Yaourts, entamé : à finir d'ici
mercredi », « Yaourts : un coup d'œil ? » pour une date estimée. Un aliment congelé
n'est jamais annoncé comme perdu. Le corps donne ce qu'il reste et la date en toutes
lettres (`mobile/src/notifications/expiryRules.ts`).

Les minuteurs de cuisine (voir « Les minuteurs ») sont d'autres notifications locales :
leur canal `timer` et leur préfixe `timer:` les séparent des alertes de péremption, et
reprogrammer les unes ne touche jamais aux autres.

Les alertes sont annulées puis reprogrammées en bloc à partir de l'inventaire entier
— jamais de la liste filtrée à l'écran. L'inventaire reste la seule source de vérité ;
aucun état parallèle ne peut mentir.

Deux moments déclenchent cette reprogrammation : le passage sur l'onglet Placards, et
**le retour de l'application au premier plan**. Le second est celui qui compte pour
un stock partagé : une consommation faite depuis un autre téléphone ne se voyait
qu'en repassant par l'onglet Placards, c'est-à-dire potentiellement jamais, puisque
l'application s'ouvre sur « À table », ou directement sur une fiche
depuis une notification.

> **Ce que les notifications locales ne peuvent pas faire.** Tant que l'application
> dort, l'appareil n'apprend rien : si quelqu'un consomme le dernier yaourt pendant
> la nuit, l'alerte du matin part quand même. La corriger demanderait des
> notifications serveur, donc des jetons d'appareil — un autre chantier, pas une
> option de celui-ci. La limite est écrite ici plutôt que suggérée par l'interface.

> Un lot enregistré alors qu'il périme dans moins de trois jours n'a pas d'alerte :
> l'instant est déjà passé. Il apparaît en revanche d'emblée en rouge dans la liste
> et sous le filtre « Bientôt périmés ».

## Héberger l'API — l'application ne dépend plus d'un PC allumé

Tant que l'API tournait sur un ordinateur personnel, l'application s'éteignait avec
lui, et un VPN était imposé à chaque utilisateur. L'API et la base vivent désormais
sur un hébergement permanent, joignable en HTTPS depuis n'importe quel réseau. Les
membres du foyer n'installent rien d'autre que **Miamoire**.

### L'image

`backend/Dockerfile` produit une image de production autonome, bâtie sur
[FrankenPHP](https://frankenphp.dev) — Caddy avec PHP embarqué. Elle remplace à la
fois `php -S`, que la documentation PHP réserve au développement, et l'attelage
nginx + PHP-FPM + superviseur.

Elle ne contient **aucune instruction propre à un hébergeur** : les migrations
tournent au démarrage du conteneur plutôt que par un mécanisme maison (`release
command` chez l'un, `preDeploy` chez l'autre, rien du tout chez un troisième). La
même image se déploie donc sur Fly.io, Railway, Render, Koyeb ou Clever Cloud.

```bash
cd backend
docker build -t miamoire-api .
```

### Le déploiement

Quelle que soit la plateforme, la marche à suivre est la même :

1. Créer une base **PostgreSQL managée** ; elle fournit un `DATABASE_URL`.
2. Déployer le dossier `backend/` — toutes ces plateformes détectent le `Dockerfile`.
3. Définir les variables ci-dessous.
4. Relever l'URL HTTPS attribuée (`mon-app.fly.dev`, `…up.railway.app`, …).

| Variable | Valeur |
| --- | --- |
| `APP_ENV` | `prod` |
| `APP_SECRET` | **un nouveau secret**, jamais celui du dépôt : `openssl rand -hex 32` |
| `DATABASE_URL` | fourni par la base managée ; ajouter `?sslmode=require` |
| `TRUSTED_PROXIES` | `REMOTE_ADDR` — sans quoi la limitation de débit compte tous les visiteurs comme un seul : création de foyer (5 par heure), mais aussi suggestions de recettes (30 par heure) et lecture de tickets (10 par heure), plafonnées par adresse en plus du foyer |
| `CORS_ALLOW_ORIGIN` | `^$` : l'application mobile n'est pas un navigateur, aucune origine n'a à être autorisée |
| `GEMINI_API_KEY` | la clé du générateur de recettes — **sans elle, tout fonctionne sauf le plat du soir et les envies** |
| `GEMINI_RECIPE_MODEL` | `gemini-helium,gemini-3.6-flash` — les modèles des recettes, dans l'ordre ; vide = `GEMINI_MODEL` |
| `GEMINI_RECEIPT_MODEL` | `gemini-3.6-flash,gemini-3.5-flash-lite` — les modèles de la lecture des tickets, dans l'ordre ; vide = `GEMINI_MODEL` |
| `GEMINI_RECIPE_THINKING` | `medium` — le niveau de réflexion des recettes |
| `GEMINI_RECEIPT_THINKING` | `low` — le niveau de réflexion des tickets |
| `MODEL_ATTEMPT_TIMEOUT` | `45` — le délai d'une tentative, en secondes ; facultative (défaut de `backend/.env`) |
| `MODEL_CHAIN_BUDGET` | `90` — le budget total d'une demande de recettes ou d'un ticket, en secondes ; facultative (défaut de `backend/.env`) |
| `ANTHROPIC_MODEL` | facultative (défaut `claude-opus-5-5`) : le modèle du secours payant ; Claude reste éteint tant qu'`ANTHROPIC_API_KEY` n'est pas définie |
| `PORT` | imposé par la plateforme, repli `8080` |

Une variable oubliée ne se voyait auparavant pas au déploiement : `GET /api/health`
répondait `200` même sans clé de recettes et même sans `TRUSTED_PROXIES` (leçon nº 10,
`tasks/lessons.md`). Deux filets la remplacent désormais :

- **Au démarrage du conteneur**, `docker/entrypoint.sh` exécute `app:config:check`
  avant toute migration. `APP_SECRET` identique à celui du dépôt ou `DATABASE_URL`
  absente **empêchent le conteneur de démarrer**. `CORS_ALLOW_ORIGIN` permissif ou
  `TRUSTED_PROXIES` vide se contentent d'un avertissement dans les journaux : ce sont
  des configurations parfois légitimes selon l'hébergeur, pas des pannes.
- **`GET /api/health`** exécute un `SELECT 1` réel et déclare, sans jamais l'afficher,
  si la clé du générateur de recettes actif est présente :
  `{"status":"ok|degraded|error","database":true,"recipeProvider":"Google Gemini","recipeProviderConfigured":false}`.
  Base injoignable → `503` et `status: "error"` : plus aucun déploiement cassé ne
  répond `200`. Clé de recettes absente → `200` et `status: "degraded"` — ce n'est pas
  une panne du serveur, seuls le plat du soir et les envies sont touchés.

Ce que la sonde ne couvre toujours pas : une clé **présente mais révoquée**, et les
autres services tiers (Open Food Facts, Firebase). Pour vérifier une clé pour de bon,
un appel réel reste nécessaire :

```bash
# « Mes envies » : doit renvoyer des recettes, pas une erreur de configuration
curl -X POST https://<votre-api>/api/recipes/suggest \
  -H "X-Household: <id>" -H "X-Household-Key: <code>" -H "X-Member: <id>" \
  -H "Content-Type: application/json" \
  -d '{"people":2,"equipment":[],"exclusions":[],"allowExtraIngredients":true}'
```

L'application mobile n'a **jamais** connaissance de ces valeurs : les clés restent
côté serveur.

### La bascule des données

```bash
# Sauvegarde de la base locale
docker exec food_postgres pg_dump -U food -d food --no-owner > food.sql

# Restauration vers la base managée
psql "<DATABASE_URL de la base managée>" < food.sql

# Délivrance des codes aux foyers repris
docker run --rm -e DATABASE_URL="…" miamoire-api php bin/console app:households:issue-keys
```

Puis, dans `mobile/eas.json`, remplacer `EXPO_PUBLIC_API_URL` par l'URL HTTPS
publique et rediffuser un build. L'adresse reste modifiable dans l'application, ce
qui permet de repointer vers le PC pour développer.

### Tailscale, désormais

Tailscale garde son utilité — administrer le serveur, ou joindre l'API du PC pendant
le développement — mais **n'est plus imposé aux membres du foyer**. Le bouton
« Tester la connexion » (Profil → Serveur) interroge `GET /api/health` : c'est ce qui
distingue, depuis le téléphone, une adresse fausse d'un serveur qui ne répond pas.

## Installer et mettre à jour l'application — Firebase App Distribution

Le QR code d'un build Expo installe une version **et une seule**. Chaque correctif
demandait ensuite de recompiler, renvoyer un lien à chacun, et espérer que tout le
monde pense à le scanner : une mise à jour manuelle par personne et par version.

Firebase App Distribution renverse la charge. Les testeurs installent une fois
l'application **App Tester** de Firebase ; chaque nouvelle version leur arrive
ensuite en notification, avec ses notes de version, et s'installe comme n'importe
quelle mise à jour.

```bash
cd mobile
npm run distribute:android              # compile puis diffuse
npm run distribute:android -- --notes "Correction de l'écran Cuisiner"
```

La même commande est appelée par le workflow
[`android-distribution.yml`](.github/workflows/android-distribution.yml), déclenché
à la main depuis l'onglet Actions. Une seule implémentation pour les deux chemins :
deux scripts de diffusion, c'est celui qu'on lance le moins souvent qui dérive, donc
celui qui casse le jour où on en a besoin.

Le déclenchement est **manuel et non sur `push`** : une compilation occupe une
demi-heure de runner. Diffuser à chaque commit épuiserait le quota Actions et
noierait les testeurs sous les notifications — deux façons de rendre la mise à
jour automatique plus pénible que le QR code qu'elle remplace.

### La compilation se fait sur le runner, pas chez Expo

Une diffusion a mis **1 h 35**, dont quarante secondes de travail utile. Tout le
reste tenait dans une ligne de log — `Waiting for build to complete` : la file
d'attente du plan gratuit d'EAS, où un build patiente pendant que le runner GitHub
tourne à vide.

`eas build --local` exécute le même processus — même `eas.json`, mêmes identifiants
et même keystore, téléchargés depuis Expo — sur la machine qui lance déjà le script.
Vingt à trente-cinq minutes la première fois, moins ensuite grâce au cache Gradle,
et aucun crédit EAS consommé.

```bash
npm run distribute:android -- --remote          # repli : compiler chez Expo
npm run distribute:android -- --artifact-url …  # rediffuser un APK déjà compilé
```

**Le `versionCode` est le nombre de commits du dépôt plus 100** (`git rev-list --count HEAD`
+ `VERSION_CODE_OFFSET`).
Il vivait sur les serveurs d'EAS, qui l'incrémentaient à chaque compilation ; une
compilation locale ne passe plus par eux. L'historique git fait un meilleur
compteur qu'un fichier à éditer : monotone tant que l'historique reste linéaire,
identique ici et en intégration continue, et surtout **reproductible** — le même
commit produit le même numéro.

Le décalage de 100 vient de la réécriture de l'historique en novembre 2026 : le
dépôt recréé comptait 99 commits alors que les testeurs avaient déjà la version
124. Sans décalage, Android aurait refusé chaque mise à jour comme un retour en
arrière.

`app.json` en garde un, `124`, qui n'est qu'un plancher : le plus haut numéro
réellement diffusé avant le décalage. Le script refuse de diffuser en dessous, ce
qui attrape le piège le plus probable — `actions/checkout` clone en
`fetch-depth: 1` par défaut, le compte vaudrait alors 1, et Android refuse
d'installer une version dont le numéro recule. D'où le `fetch-depth: 0` du
workflow.

### Mise en place, une fois

1. Créer un projet sur [console.firebase.google.com](https://console.firebase.google.com),
   y ajouter une application **Android** avec le paquet `com.theo.food`.
   Aucun `google-services.json` n'est nécessaire : App Distribution ne demande pas
   d'intégrer un SDK dans l'application.
2. Relever l'**App ID** (`1:123456789:android:abcdef`) dans les paramètres du projet.
3. Dans App Distribution, créer un **groupe de testeurs** — alias `testeurs` par
   défaut ici — et y inscrire les adresses e-mail du foyer.
4. Créer un **compte de service** Google Cloud avec le rôle
   *Firebase App Distribution Admin*, et télécharger sa clé JSON.
5. Déclarer les secrets du dépôt (Settings → Secrets and variables → Actions) :

| Secret | Contenu |
| --- | --- |
| `EXPO_TOKEN` | jeton d'accès Expo (expo.dev → Access tokens) |
| `FIREBASE_ANDROID_APP_ID` | l'App ID relevé à l'étape 2 |
| `FIREBASE_SERVICE_ACCOUNT` | le **contenu** de la clé JSON, pas son chemin |
| `FIREBASE_TESTER_GROUPS` *(variable)* | alias des groupes, défaut `testeurs` ; le champ `groups` du lancement le remplace, et il est obligatoire hors de `main` |

En local, les mêmes valeurs se passent par l'environnement, `GOOGLE_APPLICATION_CREDENTIALS`
pointant cette fois vers le **fichier** de clé.

> **Si la CLI Firebase refuse le compte de service.** `firebase login:ci` est
> déprécié et le compte de service est le chemin recommandé, mais la CLI ignore
> encore `GOOGLE_APPLICATION_CREDENTIALS` dans certains environnements
> d'intégration continue ([firebase-tools#8505](https://github.com/firebase/firebase-tools/issues/8505),
> [#10726](https://github.com/firebase/firebase-tools/issues/10726)). Le script
> accepte alors `FIREBASE_TOKEN` comme repli — explicitement, et non par accident.

> **Non vérifié de bout en bout.** Le script et le workflow n'ont pas pu être
> exercés contre un vrai projet Firebase : il n'en existe pas encore, et aucun
> secret n'est déclaré. Seules les gardes d'entrée et la validité du YAML ont été
> contrôlées. La première diffusion est donc à surveiller.

### L'adresse de l'API

`EXPO_PUBLIC_API_URL` dans `eas.json` porte l'URL HTTPS publique de l'API. Ce n'est
qu'un défaut : **l'adresse du serveur reste modifiable dans l'application**, donc un
même build couvre les trois façons de joindre l'API.

| Contexte | Adresse à saisir | Prérequis |
| --- | --- | --- |
| Usage normal | `https://mon-app.exemple.dev` | aucun — Wi-Fi, 4G ou 5G |
| Développement, Wi-Fi | `192.168.x.x:8000` | Port 8000 autorisé en entrée dans le pare-feu |
| Développement, USB | `localhost:8000` | `adb reverse tcp:8000 tcp:8000` |

Chaque membre du foyer installe l'application depuis App Tester, puis saisit le
**code du foyer** que vous lui transmettez depuis Profil → « Partager le code ».

`autoIncrement` est activé dans `eas.json` : sans un `versionCode` croissant,
Android refuse d'installer une nouvelle version par-dessus la précédente — et la
notification de mise à jour mènerait à une installation qui échoue.

### APK compilé localement

```bash
cd mobile
npx expo prebuild --platform android
cd android
EXPO_PUBLIC_API_URL="http://<IP-DU-PC>:8000/api" ./gradlew assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```

Deux réglages indispensables vivent dans `app.json`, via `expo-build-properties`, et
non dans le dossier `android/` — celui-ci est régénéré à chaque `prebuild`, ce qui
effacerait toute correction faite à la main :

- `usesCleartextTraffic` — sans lui, l'APK de production rejette silencieusement
  tous les appels HTTP vers l'API locale ;
- `buildArchs: ["arm64-v8a"]` — compiler les quatre ABI est du temps perdu.

## Tests

```bash
cd backend && php vendor/bin/phpunit    # 230 tests
cd mobile  && npm run typecheck
```

`.github/workflows/ci.yml` exécute les deux commandes ci-dessus sur chaque `push` et
chaque *pull request*, contre une vraie base PostgreSQL de service — jamais nulle
part auparavant. `vendor/bin/phpunit --fail-on-skipped` y remplace la commande
locale : en local, sans base, les tests suivants doivent continuer à s'ignorer
plutôt qu'échouer ; en intégration continue, un seul test ignoré fait échouer le
job, pour qu'un défaut de migration ne se déguise plus en suite verte.

Trente-deux d'entre eux exigent une vraie base PostgreSQL — ni la concurrence ni un
`ORDER BY` ne se simulent avec des doublures. Ils sont **ignorés** si elle est
absente, jamais rouges :

```bash
cd backend
php bin/console doctrine:database:create --env=test
php bin/console doctrine:migrations:migrate --env=test --no-interaction
```

Les tests couvrent la logique dont une erreur corromprait l'inventaire — conversion
d'unités, correction d'unité entre familles, normalisation des noms d'ingrédients,
identité des variantes, détection de l'état des produits, allocation FEFO,
suivi des exemplaires, consolidation d'une proposition, archivage, chaque mouvement
de stock — celle dont
une erreur ouvrirait un foyer — génération du code, tolérance de saisie, refus d'un
code absent, faux, ou appartenant à un autre foyer — et celle dont une erreur
mettrait quelqu'un en danger : chaque contre-exemple du tableau des exclusions
alimentaires a son test.

### La concurrence, testée pour de bon

`RecipeConfirmationConcurrencyTest` lance **un second processus PHP** : dans un
programme mono-thread, un verrou qu'on prend soi-même ne bloque jamais, et un test
qui reste dans un seul processus passerait sans rien démontrer.

Ce second processus verrouille un lot de 500 g, le tient, puis le descend à 50 g et
valide — pendant qu'une confirmation de 200 g arrive dessus. Le stock final départage
les deux implémentations possibles :

| | Stock final | Ce qui s'est passé |
| --- | --- | --- |
| **Avec** le verrou avant planification | **50 g** | La confirmation attend, relit 50 g, constate que son plan n'est plus réalisable, n'écrit rien |
| **Sans** le verrou | **300 g** | Elle avait planifié sur les 500 g lus avant l'attente et a écrit 500 − 200 par-dessus : 250 g de tomates apparus de nulle part |

Le test a été vérifié par mutation — verrou retiré, il échoue avec exactement
`300.0 !== 50.0`. Un test de concurrence qui passe dans les deux cas ne prouve rien,
et la première version de celui-ci était dans ce cas : elle n'observait qu'une
exception, or l'écriture bloque de toute façon sur le verrou de ligne. C'est la
quantité finale, et elle seule, qui distingue les deux comportements.

### L'ordre de consommation, et les exemplaires

Même méthode pour les deux règles ajoutées ensuite. En retirant l'ouverture
automatique d'un exemplaire et le tri « entamé d'abord », **dix tests** passent au
rouge — dont `OpenedLotPriorityTest`, qui interroge l'ordre réellement produit par
PostgreSQL et non une liste rendue par une doublure. Sa contre-épreuve compte autant
que son cas nominal : un lot ouvert ne doit **jamais** passer devant un lot qui
périme plus tôt.

> **Ce que les tests ne couvrent toujours pas.** Le parcours des écrans sur un
> appareil : `tsc` et un bundle qui se construit ne prouvent rien sur l'ordre des
> rendus (leçon n° 9). Le bundle Metro compile bien les 1 410 modules, mais Expo Go
> segfault au lancement sur émulateur x86_64 (SDK 57 + Fabric) — un défaut
> d'environnement, pas de l'application. La vérification reste à faire sur un
> téléphone réel.

## API

Toutes les routes sont sous `/api`. **Trois** sont publiques, et elles seules : santé,
création, adhésion — c'est-à-dire ce qui précède l'accès à un foyer. Toutes les autres
exigent `X-Household` **et** `X-Household-Key` ; celles qui écrivent exigent en plus
`X-Member`. Les trois routes qui appellent un modèle, `POST /recipes/suggest`, `POST /dinner`
et `POST /grocery-returns/receipt`, sont en plus plafonnées par foyer et par adresse IP
(30 appels par heure pour les deux premières ensemble, 10 pour la dernière) : au-delà, `429` et
`{"error": "Trop de demandes en peu de temps. Réessayez dans quelques minutes."}`.

Cette règle était écrite ici avant d'être tenue : les trois routes `/products` ne
demandaient rien, dont `POST /products`, une écriture dans le catalogue partagé par
tous les foyers. Elle est désormais vérifiée route par route par
`ApiAuthenticationTest`, qui attaque l'API en HTTP — aucun test de service ne peut
voir une dépendance qu'un contrôleur a simplement oublié de déclarer.

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/health` | Serveur joignable ? Seule route sans en-tête `X-Household` |
| `POST` | `/households` | Crée un foyer et délivre son code, une seule fois |
| `POST` | `/households/join` | Ouvre un foyer à partir de son code |
| `POST` | `/households/{id}/access-key` | Délivre un nouveau code (perdu ou divulgué) |
| `GET` `PATCH` `DELETE` | `/households/{id}` | Nom et exclusions alimentaires du foyer |
| `POST` | `/households/{id}/members` | Ajoute un prénom au foyer |
| `DELETE` | `/households/{id}/members/{memberId}` | Retire un membre (l'historique subsiste) |
| `GET` | `/reference` | Unités, emplacements, catégories, équipements |
| `GET` | `/products/barcode/{barcode}` | Résolution d'un code-barres (cache puis Open Food Facts) |
| `GET` | `/products/shelf-life` | Durée de conservation estimée d'un aliment, et sa justification |
| `POST` | `/grocery-returns/resolve` | Fills the empty fields of a basket's lines from habits, catalogue and lexicons, with provenance and at most one question per line. No write |
| `POST` | `/grocery-returns/confirm` | Every lot of the return in one idempotent operation; matched shopping-list lines removed in the same transaction; the printed labels confirmed or set aside are learnt |
| `POST` | `/grocery-returns/receipt` | 1–3 photos, multipart `images[]` or JSON `{images: [{mediaType, data}]}` in base64: a receipt read by the model into resolved lines, with its printed labels; nothing written, the image never stored |
| `POST` | `/products` | Contribue une fiche au catalogue — **code-barres obligatoire** |
| `GET` `POST` | `/stock-items` | Inventaire filtrable ; ajout d'un ou plusieurs lots (`batches`) |
| `GET` `PATCH` | `/stock-items/{id}` | Fiche d'un lot et ses lots frères |
| `DELETE` | `/stock-items/{id}` | Archive le lot ; l'historique est conservé |
| `POST` | `/stock-items/{id}/restore` | Sort un lot des archives |
| `POST` | `/stock-items/archive-all` | Archive l'inventaire courant (`scope` : `all` ou un emplacement), pour le refaire |
| `POST` | `/stock-items/{id}/consume` | `all` · `package` · `units` · `quantity` |
| `POST` | `/stock-items/{id}/add` | Réapprovisionnement |
| `POST` | `/stock-items/{id}/correct` | Quantité exacte ou estimation |
| `POST` | `/stock-items/{id}/unit` | Répare une unité mal saisie |
| `POST` | `/stock-items/{id}/open` | Entamé / fermé |
| `POST` | `/stock-items/{id}/discard` | Produit jeté |
| `POST` | `/stock-items/{id}/freeze` | Moves a lot to the freezer; the printed date is kept |
| `GET` | `/stock-items/{id}/movements` | Journal du lot |
| `GET` | `/inventory/summary` | Inventaire agrégé par ingrédient |
| `GET` | `/inventory/cut-queue` | In-stock meat and fish whose cut is unknown |
| `POST` | `/recipes/suggest` | 3 propositions (aucune écriture) ; `priorities` impose jusqu'à 3 aliments et, facultativement, la quantité à écouler de chacun |
| `GET` | `/dinner` | Le plat du soir du foyer : son état (`none`, `preparing`, `ready`, `failed`, `cooked`) et les idées encore réalisables. Aucun modèle sollicité |
| `POST` | `/dinner` | Le prépare s'il n'y en a pas, avec le corps de `/recipes/suggest` ; sinon rend ce qui est déjà prêt |
| `POST` | `/recipes/prompt` | Même corps que `/recipes/suggest` : la consigne et l'inventaire en un texte à coller dans un autre assistant ; chaque recette de la réponse se termine par un bloc d'import. Aucun modèle sollicité, aucune écriture |
| `POST` | `/recipes/modification-prompt` | `{savedRecipeId}` ou `{recipe}` : une recette et l'inventaire, à faire modifier par un autre assistant. Aucune écriture |
| `POST` | `/recipes/import` | `{text}` : lit les recettes collées depuis un autre assistant, les rattache au stock, refuse celles qui enfreignent une exclusion. Aucune écriture : on garde la sienne avec `POST /recipes/saved` |
| `POST` | `/recipes/confirm` | Applique la déduction après confirmation ; `dinner: true` dit que c'était le dîner |
| `GET` `POST` | `/recipes/saved` | Recettes conservées par le foyer ; enregistrement idempotent |
| `GET` `DELETE` | `/recipes/saved/{id}` | Une recette enregistrée, et son retrait |

## Cas limites traités

- **Produit absent d'Open Food Facts** — la base est collaborative ; la saisie
  manuelle prend le relais avec un message explicite.
- **Limite de 15 requêtes/minute/IP d'Open Food Facts** — les fiches produit sont
  mises en cache 30 jours en base ; une fiche périmée reste servie si l'API est
  injoignable.
- **Quantité inconnue** — « plein », « environ la moitié », « presque vide » ou
  « quantité inconnue » ; ce dernier choix marque le lot comme estimé sans inventer
  de chiffre.
- **Unités hétérogènes** — conversions uniquement à l'intérieur d'une famille
  (masse, volume, unité, portion). Convertir des grammes en litres demanderait une
  densité inconnue : c'est refusé plutôt que deviné.
- **Unité mal choisie à la saisie** — « g » au lieu de « unité » se répare depuis la
  fiche. Entre deux familles, aucune conversion n'existe : la quantité restante est
  redemandée plutôt que devinée. Un mouvement de correction en garde la trace, et le
  conditionnement de référence d'un produit saisi à la main suit la correction.
- **Plusieurs lots, plusieurs dates** — saisis en un geste, consommés FEFO.
- **Aucune date imprimée** — fruits, légumes, vrac, restes : la durée de conservation
  est estimée à partir de l'aliment et de son rangement, et signalée comme estimation.
- **Plat maison sans code-barres** — saisie libre : elle crée une variante du foyer,
  et ne pollue plus le catalogue partagé mondialement.
- **Même aliment sous deux formes** — tomates fraîches et en conserve font deux lignes
  d'inventaire, avec leurs quantités et leurs états propres.
- **Consommation supérieure au stock** — bornée au restant ; le mouvement journalisé
  porte la quantité réellement retirée, jamais celle demandée. Pour une recette, un
  plan incomplet n'écrit rien du tout et renvoie ce qui reste disponible.
- **Confirmation envoyée deux fois** — la clé d'opération la rend rejouable sans
  seconde déduction.
- **Recette proposant un allergène** — écartée par un contrôle automatique, jamais
  seulement signalée.
- **Plusieurs exemplaires d'un même lot** — trois sachets de 500 g dont 250 g ont
  servi : un seul est entamé, les deux autres restent fermés, et c'est l'entamé qui
  repart en premier.
- **Quantité prélevée sur un produit fermé** — l'exemplaire s'ouvre du même geste ;
  le stock ne peut plus baisser sur un produit affiché comme scellé.
- **Quantité utilisée différente de la recette** — chaque ligne est modifiable avant
  la déduction, et une ligne à zéro n'est pas déduite.
- **Aliment imposé ignoré par le modèle** — la recette est écartée avec son motif,
  comme pour les exclusions ; la clé fait foi, pas le libellé.
- **Même recette enregistrée deux fois** — l'empreinte du contenu porte un index
  unique par foyer : aucun doublon, même depuis deux téléphones au même instant.
- **Lot archivé par erreur** — l'archivage ne retire rien : le lot revient avec sa
  quantité, son exemplaire entamé et son historique. « Voir ce qui est mis de côté », en bas de
  l'onglet Placards, le retrouve.
- **Serveur injoignable à l'ouverture de l'application** — seul un code refusé
  (401 ou 404 : code régénéré ailleurs, foyer supprimé) ramène à la mise en route.
  Une panne de réseau ou un serveur en erreur affiche « Serveur injoignable » avec
  un bouton « Réessayer » et l'adresse du serveur : le foyer reste enregistré sur le
  téléphone, et la mise en route n'est pas proposée, car y créer un foyer
  remplacerait le code conservé.
- **Serveur injoignable pendant le chargement d'une recette enregistrée** — un 404
  seul conclut à « Recette introuvable » ; une panne s'affiche comme une panne, avec
  un bouton « Réessayer ». Annoncer la disparition d'une recette qui n'a pas bougé
  ferait chercher un problème là où il n'y en a pas.
- **Réponse qui n'est pas du JSON** — page d'erreur d'un répartiteur, portail Wi-Fi
  captif, passerelle en 502 : le client renvoyait le `SyntaxError` brut de
  `JSON.parse` (« Unexpected token < »). C'est une panne de transport, et elle se
  présente comme telle.

## L'interface : une assiette par écran

L'application a trois onglets, **À table**, **Placards** et **Courses**, et un bouton rond
« + » qui ouvre le scanner. « Mes envies » s'ouvre depuis À table, le foyer depuis Placards
(`mobile/src/navigation/`).

Les écrans sont redessinés un par un. Les pièces communes sont dans `mobile/src/design/` :
couleurs et tailles (`tokens.ts`), assiettes et aliments dessinés (`Plate.tsx`, `art.ts`,
`foods.ts`), boutons et champs (`controls.tsx`), mise en page (`layout.tsx`), attente et panne
(`states.tsx`), assiette d'un plat (`dishes.ts`). Un écran redessiné n'importe que de là ; un écran qui ne l'est pas encore garde
`mobile/src/theme.ts`.

**Placards** (`mobile/src/stock/`) montre d'abord trois assiettes : ce qui est à manger dans les
quatorze jours. Un aliment **dont la date est passée n'y figure jamais**, il est en tête de la liste,
sous « Date passée », et sa page propose de le jeter avant tout. La liste va de ce qui presse à ce
qui attend ; un surgelé ne presse pas. « −1 » retire une pièce quand l'aliment se compte (un œuf,
pas la boîte), sinon un paquet, l'entamé d'abord. La page d'un aliment tient en trois sous-pages :
corriger ce qui a été mal noté, modifier la fiche, lire son histoire.

**Ranger les courses** : « + » ouvre le scanner, où chaque produit montré à l'assiette entre dans un
panier gardé sur le téléphone ; rien n'est écrit avant la fin. Un ticket photographié remplit le même
panier. « Fini » ouvre le tri (`mobile/app/shopping-review.tsx`) : une question au plus par produit
(`mobile/src/shopping/basketText.ts`), un bouton qui range tout le reste, et ce qui attend encore une
réponse reste dans le panier. L'ajout à la main (`mobile/app/add.tsx`), lui, écrit tout de suite.
L'image de la caméra n'est pas découpée en rond : le bord de l'assiette est dessiné par-dessus, car
Android peint la caméra sur une surface qui ignore les coins arrondis.

**Courses** (`mobile/app/(tabs)/shopping-list.tsx`) se lit en magasin, d'une main et avec un mauvais
réseau : cocher répond tout de suite et se défait si le serveur refuse, et rien ne change de place
sous le doigt ; les produits pris ne descendent qu'à la prochaine ouverture. « Avant de partir »
confronte la liste aux placards et dit à quel point il en est sûr ; « On en a déjà ? » lit un
code-barres en rayon et répond, sans rien ajouter. Aucun de ces écrans n'appelle un modèle.

Android dessine l'application sous le clavier : `Screen`, `ListScreen` et `Dialog` lui laissent sa place
(`mobile/src/design/KeyboardRoom.tsx`), un écran n'a rien à faire de plus.

Trois règles de message :

- **Une panne se dit une fois**, sur une assiette cassée, avec ce qui reste vrai (« Rien n'est
  perdu ») et un seul bouton. L'adresse du serveur n'y figure pas.
- **Un geste retenu garde son « Annuler »** : ni une nouvelle venue du fond, ni l'échec d'un
  geste précédent ne le remplacent. Ils attendent leur tour (`mobile/src/components/toasts.ts`).
- **La fin d'une préparation se dit partout** : « Vos trois plats sont prêts », avec « Voir ».

## Accessibilité

Les composants partagés — `Button`, `Chip`, `Field`, `Badge`, `ErrorBanner`,
`EmptyState`, `Loader` — portent leur rôle, leur libellé et leur état. C'est là que
le travail est le plus rentable : tout l'écran en hérite.

Trois cas demandaient davantage, parce que l'information n'existait que visuellement :

- un `Chip` sélectionné ne l'était que par sa couleur, et une ligne du sélecteur
  d'aliment que par un « ✓ » — `accessibilityState={{ selected }}` le dit désormais,
  et le glyphe est marqué comme décoratif ;
- les boutons `−` et `+` n'avaient pour libellé que leur glyphe : ils annoncent leur
  action, et la valeur courante est portée par `accessibilityValue` ;
- une ligne de stock ou de journal est lue d'un bloc plutôt qu'en cinq textes
  séparés, et un `Pressable` imbriqué dans une carte (« Retirer de mes recettes »)
  nomme la recette qu'il retire.

> Vérifié par lecture et par `tsc`, **pas encore avec TalkBack sur un appareil**.
> Comme pour l'ordre des rendus, seul le téléphone fait foi.

