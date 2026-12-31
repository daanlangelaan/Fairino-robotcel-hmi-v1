# R37 · Beoordeling per knop in 3.7.2-productie.4

Deze beoordeling geldt voor de bestaande lokale productie-HMI, FR5, M31 en Wieland N9. De tabel scheidt de toestand van de machine, de volgorde van een opdracht en keuzes van de HMI. De simulatie kan een vastloper in de software aantonen. Ze meet geen vrije mechanische ruimte, druk in een cilinder of contactstand van K1.

## Wat is hersteld

| Reproduceerbaar in productie.3 | Wijziging in productie.4 | Grens van de wijziging |
|---|---|---|
| SI en ACT zijn al hoog bij het inlezen. Wieland Stop slaagt. Toegang en Reset blijven grijs doordat alleen een eerdere Start de bediener en de asstand vastlegde. | De eerste afzonderlijk gekozen en volledig teruggemelde Stop kan zelf deze referentie leveren. Daarna kunnen Toegang en Reset beschikbaar komen. | Alleen met lokale bewaking en doorlopende FR5-stilstand. Geen overname van een oude stopvergrendeling, ventielen of productie. Geen eerder waargenomen procesuitgang of weggevallen toevoer. |
| Een voorraadmelding wijzigt tussen de keuze en de controle vlak vóór een ventielopdracht. Ook zonder verzending verliest de sessie de bediening. | Bij een verlopen keuze of uitsluitend een wijziging van DI17–22 vóór verzending vervalt de keuze. De eerstvolgende geldige meting kan nieuwe keuzes leveren. | De bediener kiest opnieuw. Geen herhaling. Bij verlies van toezicht, een onverwachte uitgang of twijfel na verzending blijft de blokkade bestaan. |
| Het aantalwiel kon nog afwijken van de voorbereide order. De server eiste daarna exact het eerder gekozen aantal. | Het wiel toont het voorbereide aantal tot de orderovergang. Voor een volgende order is het aantal weer vrij te kiezen. | Instellen en vrijgeven blijven aparte handelingen. Het scherm schrijft geen aantal uit zichzelf. |

De eerste twee fouten zijn met dezelfde nieuwe tests voor en na de wijziging gereproduceerd. De derde wijziging volgt uit de schermcode. De afzonderlijke getallenfunctie is getest zonder volledige browser.

## Kast en toegang

De [server](HMI/hmi/n9-operation-session.mjs) maakt per handeling een eenmalige keuze. Bij een verlopen meting, een tegenstrijdig uitgangsbeeld of een onbevestigde opdracht kan een knop daardoor grijs zijn. [De lokale bewaking](HMI/hmi/n9-wieland-owner.mjs) en [de volgorde](HMI/hmi/n9-field-commands.mjs) controleren opnieuw bij de klik. De bestaande aanvraag voor een deur loopt via DO11. Wieland levert de reactie op die aanvraag.

| Bediening | Oordeel en reden |
|---|---|
| Lokale aanmelding | Behouden. De bron bepaalt wie het toezicht voert. CEL PRODUCTIE omvat ook productie. CEL VRIJ is onderhoud. Dezelfde bediener kan meerdere normale orders afronden. |
| Reset Wieland | Koude reset en reset na Stop blijven gescheiden. Voor de tweede is de afhankelijkheid van een door deze HMI gegeven eerdere Start verwijderd voor het hierboven beschreven geval. Reset start geen cyclus. |
| Robotvoeding aan | Behouden. EI, de K1-wachttijd, een passend kastbeeld en de lokale controllercontrole horen bij deze overgang. De netwerkcontrole levert geen gemeten K1-contact. |
| Robotvoeding uit | Blijft in de lokale variant beperkt tot de fase powered, zonder actief onderhoud. De algemene fasetabel kent ook held. Voor die route ontbreekt de onafhankelijke isolatiebevestiging in de lokale voedingsmodule. |
| Wieland Start | Behouden. Bij aangesloten toevoer vraagt de software een bewaakte nieuwe Start vanuit powered met DI12 hoog, deuren bevestigd, nul procesuitgangen en gecontroleerde FR5-stilstand. Een eerdere SI/ACT-vrijgave geeft op zichzelf geen handbediening. |
| Wieland Stop | Ook beschikbaar bij een al ingelezen vrijgave onder passend toezicht. De HMI volgt teller, echo, stopgeheugen, retouren en FR5. Ze wist geen procesuitgang. Een hoog procesbit kan het vervolg verhinderen. |
| Toegang aanvragen | Hersteld na de hierboven beschreven Stop. Dezelfde bediener en meetreeks, stopretouren, SI en ACT uit, EI en DO16 aan en vrije procesuitgangen blijven vereist. DI12 meet vóór V1. De software volgt I8, KU en de deurretouren. |
| Deur vergrendelen | Behouden. Alleen bij een eigen bevestigde aanvraag, passende deurstand en gesloten passieve deur. Daarna blijft Reset een aparte keuze. |
| Toegang en vergrendeling met voeding uit | De onafhankelijke stationsbron voor die route ontbreekt in de mini-pc-export. De normale lokale route na Stop heeft die dienst niet nodig. |
| Start- en resetpuls wissen | De N9-server kent hiervoor geen losse opdracht. Handmatig wissen zou de controle van de lopende puls doorkruisen. |

Code voor de [Stop](HMI/hmi/n9-stop-exchange.mjs), [positie en bediener](HMI/hmi/n9-air-owner.mjs), [deur](HMI/hmi/n9-door-exchange.mjs) en [voeding](HMI/hmi/n9-local-power.mjs).

## Pneumatiek

[De ventielmodule](HMI/hmi/n9-valves.mjs) verlangt voor alle richtingen een eigen bevestigde onderhoudsstart, actuele bewaking, beschikbare Stop, DI12 hoog, geen productie of lijmopdracht en een kloppend uitgangsbeeld. Alleen de andere richting krijgt een keuze. Er is één opdracht tegelijk. Na een cilinderopdracht worden twee afzonderlijke metingen van de gevraagde eindstand afgewacht.

| Knoppen | Actie en beoordeling |
|---|---|
| Grijper openen / sluiten | DO1 uit / aan. Klem, pers en schuiven in rust. DI3–5 zijn een indicatie bij handbediening. DO1 bevestigt geen grip. |
| Filterklem openen / sluiten | DO2 uit / aan. DI6/7 moeten overeenkomen. Pers terug, grijper en schuiven niet aangestuurd. De klem openen onder een uitgestuurde pers blijft geblokkeerd. |
| Aandrukker terug / aandrukken | DO6 uit / aan. DI8/9 en gesloten klem bevestigd. Geen grijper- of schuifopdracht. |
| Keerklepschuif 1 sluiten / openen | DO7 uit / aan. Eigen paar DI11/10, andere schuif uit, grijper uit, klem open en pers terug. Een ontbrekende DI15 blokkeert deze schuif op zichzelf niet. |
| Keerklepschuif 2 sluiten / openen | DO3 uit / aan. Eigen paar DI15/14, andere schuif uit, grijper uit, klem open en pers terug. Een ontbrekende DI11 blokkeert deze schuif op zichzelf niet. |

**Open ontwerpvraag.** De gedeelde controle van DI6/7 en DI8/9 en de onderlinge uitsluiting van actuatoren komen uit de HMI. Een ontbrekende klem- of persstand blokkeert daardoor ook de grijper en beide schuiven. De I/O-lijst en het kastmodel geven geen uitsluitsel over de mechanische afhankelijkheid bij elke handstand. Deze voorwaarden zijn behouden. Ze zijn hiermee niet als eis van Wieland aangemerkt.

## Productie

| Knop | Oordeel en reden |
|---|---|
| Aantal kiezen / Overnemen | Lokale keuze van 1 t/m 250. Het orderaantal blijft zichtbaar na voorbereiden. De volgende order krijgt een nieuwe keuze. |
| Order voorbereiden | Behouden. Overdracht uit handbediening, stilstand op R37P001, vrij uitgangsbeeld, passende ingangen en bestandsvergelijking. Een afwijzing noemt nu apart de stilstand, positie, open opdracht of overdracht. |
| Lua starten | Behouden. Alleen als de host luistert en de FR5 het juiste programma gestopt meldt. De HMI controleert de bestanden en vraagt één programmastart. |
| Instellen | Behouden. HR100 hoort bij de voorbereide order. Het gekozen aantal en de terugmelding moeten overeenkomen. Het scherm kan niet meer op een ander getal blijven staan tijdens de voorbereiding van deze order. |
| Order vrijgeven | Behouden. AUTO, aandrijvingen aan, gereedschap en werkstuk 0, geldige stilstand op P001, SI, lege wachtrij, status 30, telling en communicatie worden nu met afzonderlijke meldingen gecontroleerd. |
| Start productie | Behouden. Specifieke bevestiging per order, geldige actuele bron, ordernummer, ingangen, vrije uitgangen, echo en actieve tellers. Eén CO100-aanvraag. |
| Stop na cyclus | Behouden. CO102 vraagt afronding van het lopende product bij passende programmastatus en communicatie. Dit is een procesopdracht. |
| R3.7-programma stoppen | Behouden. Na een eigen bevestigde cyclusstop en stilstaande cyclus, met het juiste nog draaiende programma en een actuele eindkeuze. |
| Volgende order | Geen nieuwe aanmelding bij normale afsluiting, dezelfde bediener en ongewijzigde verbinding. Eindstatus 850, aantal, echo, vrije uitgangen en voorraad worden opnieuw gecontroleerd. Voor de aparte Stop na normale afronding is geen voorraad nodig. |

De [productie-ingangen](HMI/hmi/r37-production.mjs) volgen de beginstand van de Lua. Grijper open, klem open, pers terug, schuiven dicht, toevoer aanwezig, DI13 vrij en voorraad op DI17–22 en DI2 of DI16. De [FR5-controle](HMI/hmi/r37-fr5-files.mjs) vergelijkt de gerapporteerde versie, de geladen Lua en de puntentabel. Een andere versie of bestandsinhoud kan de overdracht blokkeren. De pakketcontrole zelf bevestigt de actieve tabel op de echte controller niet.

Zie ook [orderoverdracht](HMI/hmi/r37-local-production.mjs), [scherm](HMI/hmi/app.js) en [ordervervolg](HMI/hmi/r37-continuation.mjs).

## Overige knoppen

| Knop | Oordeel |
|---|---|
| Softwarestop | De oude knop heeft geen actieve N9-opdracht. Er is geen generieke schrijfroute toegevoegd. |
| Cel inschakelen | De oude generieke vrijgave hoort bij een ander profiel. R37 gebruikt de afzonderlijke kast- en orderopdrachten. |
| Reset controller | In deze configuratie niet gekoppeld aan een FR5-reset. Reset Wieland heeft een eigen opdracht. |
| Melding bevestigen | De oude ack-opdracht ontbreekt in het N9-profiel. Een schermbevestiging kan een actieve controllerfout niet opheffen. |
| Reset softwarestop | De oude algemene route is in dit profiel niet beschikbaar. Een actieve softwarestop blijft een aparte diagnose. |
| Tabbladen, baanstap kiezen, vorige en volgende | Alleen navigatie. De lijstgrenzen blijven gelden. |
| Meetreeks opslaan, lijst wissen, status uitlezen | Lokale weergave en uitlezing. Opslaan vereist gegevens. Eén uitlezing tegelijk. |
| Storingsvideo kiezen, bekijken en opnieuw laden | Vereist een bestaande opname of selectie. Geen machineopdracht. |
| Desktop / Naar desktop | Sluit het venster voor zover de browser dit toestaat. Geeft geen stopopdracht. |

[Simulatieresultaten](SIMULATIE.md) · [Installatie en herstel](MINIPC.md) · [Technische controlepunten](BLOKKADES.md)
