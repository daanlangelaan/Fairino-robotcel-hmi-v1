# R37 op de mini-pc en de FR5

**3.7.2-productie.4 bevat een HMI-update. De [R37_AUTO.lua](HMI/hmi/r37-host/dist/R37_AUTO.lua) is ongewijzigd.** Kom je van 3.7.2-productie.1, .2 of .3 en staat de bijbehorende Lua al op de FR5, dan volstaat na controle van de bestanden de HMI-update. De oude Lua uit de export van 31 december hoort bij [3.7.1-minipc.4](https://github.com/daanlangelaan/Fairino-robotcel-hmi-v1/tree/cc61777e33df20f6c3d7c38efd13e306254cde9f/R37). De bestandsnaam is gelijk gebleven. De HMI controleert de inhoud. Gebruik alleen de bestanden uit deze R37-map.

Deze combinatie is in simulatie getest. Er is niets op de cel geïnstalleerd. De installer wisselt alleen de HMI. Hij uploadt geen Lua, verandert de bestaande puntentabel niet en wijzigt geen Wieland-programma.

Dit is een update voor een bestaande installatie. Begin met de controle. Deze leest het lokale profiel en de pakketbestanden. Ze bedient de machine niet. De bestanden in de hoofdmap van de repository horen bij een oudere HMI. Gebruik uitsluitend de map R37 van deze branch.

## 1 · Controleren

Voer dit uit op de mini-pc. Bij een al uitgepakte download volstaat de stap vanaf de map R37.

```bash
git clone --single-branch --branch codex/r37-productie https://github.com/daanlangelaan/Fairino-robotcel-hmi-v1.git r37-update
cd r37-update/R37
sha256sum --quiet -c SHA256SUMS
sudo python3 -I minipc.py check
```

De update gebruikt systemd, de bestaande dienst `fairino-hmi.service`, gebruiker en groep `fairino`, Python 3 en Node vanaf 20.3 op `/usr/bin/node`. Het bestaande toezichtvenster werkt lokaal onder de gebruiker `longus` op de actieve X11-sessie van seat0. De browser gebruikt [de lokale HMI](http://127.0.0.1:8787/). Er zijn geen nieuwe npm-pakketten nodig.

| Controle | Wat de update gebruikt |
|---|---|
| Dienst en camera | De geïnstalleerde units blijven staan. Controleer afwijkingen met het [dienstbestand](HMI/deploy/systemd/fairino-hmi.service). |
| Lokale instellingen | Vergelijk `/etc/fairino-hmi.env` met [r37.env.example](HMI/deploy/systemd/r37.env.example). Het voorbeeld bevat geen bruikbaar M31-adres. |
| M31 | De installer controleert de bestaande lokale identiteit en bewaart bij de eerste installatie een aparte kopie in `/etc/fairino-hmi-n9.mac`. Bij verschil stopt de installatie. De HMI blijft de werkelijke module bij het uitlezen controleren. |
| N9 | Het bestaande `/etc/fairino-hmi-n9-session.json` bevat onder andere de projectspecifieke beoordeling, revisie en vijf stopwoorden. De update maakt hier geen waarden voor aan. |
| FR5 | De controle vergelijkt de twee **meegeleverde** bestanden met het [manifest](HMI/hmi/r37-host/dist/manifest.json). De versies op de controller moeten afzonderlijk overeenkomen. Er wordt niets naar de robot geüpload. |
| Station | Zonder `/run/fairino-hmi-n9-input.sock` gebruikt productie de lokale route. Een al aanwezige stationsbron krijgt bij opstarten voorrang. De keuze blijft vast gedurende de sessie. De externe bron blijft nodig voor een deurvraag bij uitgeschakelde voeding. |

Het venster voor lokaal toezicht op `/run/fairino-hmi-n9-custody.sock` ondersteunt de kast en het onderhoud, de deurroute na Stop en de afzonderlijke overdracht naar productie. De simulatie levert geen veldgegevens.

### Versies controleren

Bewaar vooraf een export van de huidige Lua en de actieve punttabel en noteer de gekozen tabel en programmanaam. De verwachte SHA-256 van het nieuwe controllerbestand is `e2c781b801634a9d4152b2e52d148943785b2346fdda7f742a8038279c925b54`. De oude export begint met `0655a126`. De [referentietabel](HMI/hmi/r37-host/point_table_R37_ALL_VM.db) is ongewijzigd en begint met `0156c359`. De vergelijking van de oude Lua met deze nieuwe HMI hoort een verschil te melden.

Deze optionele opdracht leest lokale bestanden. Het tweede bestand mag je weglaten als er geen binaire uitvoer van de punttabel is. De vergelijking geeft dan ook aan dat alleen de Lua is gecontroleerd. Bij een afwijkend SQLite-bestand geeft de controle zo mogelijk apart aan welke punten of velden verschillen. De bestandsvergelijking blijft bij een verschil negatief.

```bash
python3 -I minipc.py compare /pad/naar/R37_AUTO.lua /pad/naar/point_table_R37_ALL_VM.db
```

De 110 referentiepunten komen overeen volgens de export. Er is één extra punt op de controller. De vergelijking van de actieve punten op 31 december is geen nieuwe bytevergelijking van de database. Bij **Ingebruikname** zie je de HMI-referentie. Pas bij een actuele sessie met de overeenkomstige bron en tabel verschijnt de sessiebevestiging.

**Procesfout 212** komt uit de Lua. De droogpositie op M31 DI13 moet eerst vrij zijn, na plaatsen op R37P081 bezet en na doorschuiven bij R37P086 weer vrij. Een blijvend lage ingang blokkeert de beginstand niet, maar wel de vervolgstap na plaatsing. Wieland I13 heeft een andere functie en hoort bij de terugmelding van de slotrelais.

## 2 · Wisselen bij buiten bedrijf gestelde cel

Gebruik dit alleen in een onderhoudsmoment. Sluit het lokale toezichtvenster en zorg dat er geen actieve bediening of lopend programma is. De installer weigert een wissel bij een actieve HMI of openstaande transacties. De bestaande applicatiemap verhuist in zijn geheel naar een gedateerde back-up. Eigen toevoegingen in die map staan daarna alleen nog in de back-up. Controleer die vooraf. De installer laat de instellingen in /etc en de registraties in /var/lib staan.

```bash
sudo systemctl stop fairino-hmi.service
sudo python3 -I minipc.py install
```

Bewaar de afgedrukte herstelopdracht. Alleen als de Lua nog moet worden bijgewerkt, plaats je tijdens dezelfde onderhoudsperiode via de lokale Fairino-programmabeheerder de exacte [R37_AUTO.lua uit dist](HMI/hmi/r37-host/dist/R37_AUTO.lua) op de FR5. Selecteer de Lua als gestopt programma. Houd de programmanaam gelijk. Kopieer het ruwe bestand zonder tekstconversie. Behoud de gecontroleerde actieve tabel. Lees beide bestanden terug en gebruik `compare` hierboven met die nieuwe export. Onderzoek een tabelverschil voordat je een bestand vervangt. De code controleert ook bij iedere voorbereiding en programmastart de bestanden op de FR5.

Na de wissel van beide onderdelen kun je de dienst starten en de status bekijken.

```bash
sudo systemctl start fairino-hmi.service
python3 -I minipc.py status
```

De statusopdracht leest één lokaal HMI-bericht. Controleer versie 3.7.2-productie.4, de verbindingen en de actieve fase. Bij een opstartfout geeft `sudo journalctl -u fairino-hmi.service -n 40 --no-pager` de lokale fout. Verwijder geen openstaande registraties.

## 3 · Bediening

Op de bedienpagina staat onder **Ingebruikname** welke bron of terugmelding ontbreekt. De kastknoppen werken met dezelfde afzonderlijke bevestigingen en teruglezingen als in R37. Er is geen automatische opdracht bij opstarten, vernieuwen of verbindingsherstel.

Het lokale toezichtvenster opent via de bestaande terminal op de mini-pc.

```bash
sudo /usr/bin/dash /opt/fairino-robotcel-hmi/hmi/n9-ei-local.sh
```

Het venster toont een verklaring die past bij de gemeten toevoer. Bevestig die uitsluitend als de beschreven toestand ter plaatse klopt. DI12 zit vóór V1. Een gemeten hoge SI/ACT bij het starten van de HMI geeft geen bestaande ventielsessie terug. De onderhoudsbediening hoort bij de in dezelfde sessie bevestigde Wieland Start. Het sluiten van het venster is geen stopopdracht.

**Bestaande vrijgave bij het openen van de HMI.** De nieuwe versie kan bij een afzonderlijk gekozen en volledig bevestigde Wieland Stop vastleggen wie toezicht houdt en op welke asstand de FR5 stilstaat. De HMI doet dit alleen bij doorlopende bewaking en vrije procesuitgangen. Toegang en Reset worden daarna afzonderlijk beoordeeld. Een eventueel geopende deur moet eerst weer vergrendeld zijn. Voor de handbediening blijft na Reset een aparte nieuwe Wieland Start vereist. Een bij opstarten al vergrendelde Stop valt buiten deze wijziging.

**Vervallen ventielkeuze.** Als de HMI vóór verzending alleen een verlopen keuze of een wisseling van de filtervoorraad op DI17–22 vaststelt, verstuurt ze niets. Bij actuele, geldige terugmeldingen kan de bediener opnieuw kiezen. Een ontbrekend antwoord na verzending blijft een onbevestigde opdracht. De HMI herhaalt geen van beide automatisch. Zie [beoordeling per knop](KNOPPEN.md).

### Productie onder lokaal toezicht

Deze route gebruikt het bestaande lokale toezichtvenster. Bij de aanmelding met aangesloten toevoer kies je één keer `CEL PRODUCTIE` als de verklaring op het scherm klopt. `CEL VRIJ` kiest alleen onderhoud. De HMI controleert de actieve FR5-verbinding en vergelijkt de bestanden. De operator bevestigt de actieve tabel, het toezicht en de controllerconfiguratie. Het opvragen van een bestand bewijst op zichzelf niet dat deze tabel actief is.

| Onderdeel | Configuratie voor de lokale productieorder |
|---|---|
| Profieldetails | Wieland N9 `74600EEB`, FR 3.9.5, `R37_AUTO.lua`, actieve `point_table_R37_ALL_VM.db`, R37P001 t/m R37P110, gereedschap en werkstuk 0 |
| Koppeling | Socket 0 van de FR5 naar de mini-pc op poort 18737, Modbus unit 1, HR103 als AI3 en Modbus_0 naar M31. De HMI gebruikt het bestaande netwerkprofiel en is de enige opdrachtgever. |
| Retouren | De Lua herkent bij de eerste normale schrijfactie per groep het antwoord en controleert de teruggelezen waarde. Bij AO en DO wordt true, 1 of geen retourwaarde ondersteund. Bij M wordt true of geen retourwaarde ondersteund. Eén expliciete nil, een afwijkende teruglezing of een gewijzigd retourtype wordt geweigerd. Er zijn geen aparte proefschrijfacties. |

Na de lokale aanmelding gebruik je de bestaande bedienpagina. Houd het toezichtvenster open. De nieuwe paneelacties zijn alleen beschikbaar via de lokale productiebron. Een afzonderlijke stationsdienst verzorgt zijn eigen overdracht.

1. Begin in dezelfde lokale onderhoudssessie na bevestigde **Wieland Start**. De HMI controleert onder meer stilstand op P001 in handmodus met gestopt programma, N9, de vrije procesuitgangen, de eindstanden, DI13 en voorraad. De robot rijdt niet automatisch naar P001.
2. Kies 1 tot 250 stuks en bevestig **Order voorbereiden**. De HMI controleert de bestanden en draagt de handbediening over aan productie. Het aantal hoort nu bij die order.
3. De FR5-modus en de aandrijvingen blijven lokale controllerkeuzes. Bij **Lua starten** controleert de HMI opnieuw de bestanden, de geladen programmanaam, twee actuele FR5-statusframes, AUTO, aandrijving en stilstand op P001. De bevestiging vraagt één echte `ProgramRun` aan. De verbinding moet binnen 180 seconden na het openen van de luisterpoort tot stand komen. De lopende order heeft deze tijdgrens niet.
4. Controleer het aantal in de HMI. Kies **Instellen** als het afwijkt. De HMI vergelijkt HR100 met IR103 en volgt HR101 en IR105. Een bevestigd aantal hoeft niet opnieuw geschreven te worden.
5. Bevestig **Order vrijgeven** voor deze order. **Start productie** en de bijbehorende bevestiging vragen de order via CO100 aan. De HMI controleert hoog en laag op dezelfde Modbus-verbinding en wacht op nieuwe terugmeldingen van de cyclus. Bij een onbevestigde opdracht volgt geen herhaling. Controleer dan de fysieke toestand en de werkelijke CO100-stand.
6. De HMI toont de verstreken verbindingstijd. **Stop na cyclus** is een aparte procesopdracht. Het sluiten van het venster is geen stopopdracht.

**Bestaande vrijgave bij het openen van de HMI.** De nieuwe versie kan bij een afzonderlijk gekozen en volledig bevestigde Wieland Stop vastleggen wie toezicht houdt en op welke asstand de FR5 stilstaat. De HMI doet dit alleen bij doorlopende bewaking en vrije procesuitgangen. Toegang en Reset worden daarna afzonderlijk beoordeeld. Een eventueel geopende deur moet eerst weer vergrendeld zijn. Voor de handbediening blijft na Reset een aparte nieuwe Wieland Start vereist. Een bij opstarten al vergrendelde Stop valt buiten deze wijziging.

**Vervallen ventielkeuze.** Als de HMI vóór verzending alleen een verlopen keuze of een wisseling van de filtervoorraad op DI17–22 vaststelt, verstuurt ze niets. Bij actuele, geldige terugmeldingen kan de bediener opnieuw kiezen. Een ontbrekend antwoord na verzending blijft een onbevestigde opdracht. De HMI herhaalt geen van beide automatisch. Zie [beoordeling per knop](KNOPPEN.md).

### Volgende order met dezelfde aanmelding

Laat het toezichtvenster open. De Lua sluit per order af. Na een normaal einde wacht de HMI op de ontvangst van de eindtelling en op de gestopte programmastatus van de FR5. Het lokale toezicht blijft actief. Je hoeft geen terminalopdracht in te voeren of opnieuw Wieland Start te kiezen.

1. Kies het aantal voor de volgende order. Dat mag hetzelfde aantal zijn. Kies **Volgende order**. De HMI controleert opnieuw de bestanden, de terugmeldingen en de voorraad.
2. Kies **Lua starten** op de HMI. De HMI controleert opnieuw AUTO, aandrijving en stilstand op P001. Als de FR5 deze instellingen heeft behouden, hoeft de operator ze niet opnieuw te kiezen.
3. Controleer het aantal, gebruik zo nodig **Instellen** en kies **Order vrijgeven** en **Start productie**. De oude startbevestiging is verbruikt.

De HMI bewaart alleen de aanmelding bij dezelfde operator, dezelfde lokale verbindingen, ongewijzigd N9-toezicht en een volledig bevestigde order. Het normale vervolg geldt niet na **Stop na cyclus**, een storing, een afgebroken order of verlies van toezicht. Een herstart van de HMI herstelt geen vorige aanmelding.

**Wat de termen betekenen**
De lokale aanmelding is de bevestiging in het toezichtvenster op de mini-pc. AUTO is de automatische bedrijfsmodus op de FR5. De aandrijvingen zijn de servo's van de robot. De HMI leest hun status en vraagt de start van de geladen Lua aan. Deze route wisselt geen robotmodus en schakelt de servo's niet in. De losse keuze **Start productie** vraagt de order aan.

Voor de fysieke ingebruikname staan de daadwerkelijke terugmeldingen op jouw installatie nog open. Bij de overgang naar de volgende order gaat het vooral om het terugkomen van de gestopte programmastatus, het behouden van de eindtelling en het opnieuw starten van dezelfde geladen Lua vanaf het paneel.

Als een actie ontbreekt, leest `python3 -I minipc.py status` één lokale HMI-status. De uitvoer bevat de draaiende versie, kastfase, Wieland-signalen, M31-ingangen en -uitgangen vanaf kanaal 1, FR5-status, order en deurmelding. Een naamcontrole is geen bestandsvergelijking. Een ontbrekend veld uit een oudere HMI is geen gemeten fout. Deel bij een afwijking de uitkomst van dat moment. De [controlepunten per functie](BLOKKADES.md) beschrijven de bijbehorende code.

De lokale koppeling gebruikt de bestaande referentie voor P001, een tolerantie van 0,02 graden, opeenvolgende statusframes met tellerstap 1, een maximale frameleeftijd van 200 ms en een segmenttijd van 3000 ms. De bewegingsaanroep verwacht één numerieke retourwaarde. Dit zijn instellingen uit het stationsmodel. Bevestig de geschiktheid voor de fysieke controller en het traject. De toepassingssoftware en deze tijden vervullen geen veiligheidsfunctie.

### Toegang na een normaal afgeronde productieorder

Sinds 3.7.2-productie.3 kan dezelfde bediener ook na een volledige order kiezen voor **Wieland Stop**. De route begint bij een door de HMI bevestigde eindtelling en een normaal afgesloten Lua. Voor een volgende order zonder toegang blijft de route **Volgende order** in gebruik.

De bestaande onderhoudscontrole verwacht de FR5 in handmodus, het programma gestopt, de aandrijvingen uit, een lege wachtrij en actuele stilstand op P001. Dit zijn afzonderlijke controles op de controller. De HMI doet geen moduswisseling. Ook de ongewijzigde N9-teller, het oorspronkelijke toezicht en de vrije procesuitgangen zijn vereist. Lege voorraad verhindert een volgende order en laat de stoproute beschikbaar.

Pas na de uitdrukkelijke keuze **Wieland Stop** geeft de productiebron de bediening terug aan de bestaande stopprocedure. De HMI controleert de stopuitwisseling met Wieland. Toegang en vergrendeling blijven afzonderlijke keuzes. Er komt geen ventielbediening terug vóór reset en een afzonderlijke nieuwe Wieland Start. Deze overgang is in het model getest. Een onvolledige order, onderbroken verbinding of **Stop na cyclus** telt niet als deze normale afsluiting.

### Normale toegang na Stop in de simulatie

Deze proef begint met een door dezelfde lokale onderhoudssessie bevestigde Wieland Start. Het model houdt DO16 en de toevoermelding DI12 hoog. De werkelijke K1-contactstand en de druk achter V1 blijven onbekend. Deze route is geen energie-isolatie.

1. Na Wieland Stop controleert de HMI de stopecho en de terugname van de aanvraag, het stopgeheugen, SI en ACT uit en de retouren I11, I12, I14 en I15. De FR5-stilstand en het oorspronkelijke lokale toezicht blijven bewaakt. Procesuitgangen moeten vrij zijn.
2. **Toegang aanvragen** is een aparte keuze. De HMI vraagt DO11 aan en volgt I8, de wachttijd van vijf seconden, KU, I13 en S1. De HMI schakelt het slot niet rechtstreeks. Geen automatische terugname bij een onzekere uitkomst.
3. Bij een open passieve deur vervalt de keuze voor vergrendelen. Na het sluiten van beide deuren vraagt **Deur vergrendelen** een afzonderlijke bevestiging van de vrije slotzone. De HMI trekt DO11 terug en controleert de retouren. De stop blijft staan.
4. **Reset** en **Wieland Start** zijn afzonderlijke keuzes. In deze sessie kan de reset met toevoer vóór V1 plaatsvinden. De reset geeft geen startpuls. Pas na een nieuwe bevestigde Start komt onderhoud opnieuw beschikbaar.

De vorige route met fysiek afgesloten lucht en een nieuwe lokale bevestiging blijft beschikbaar. Een achtergebleven procesuitgang of een onbevestigde opdracht wordt niet gewist. De grijper toont DI3, DI4 en DI5 apart. Een uitgangsterugmelding bewijst geen grip.

## Herstel

Zet de cel buiten bedrijf, sluit het toezichtvenster en stop de dienst. Gebruik de bij het installeren getoonde opdracht met de werkelijke back-upnaam. De vorige applicatiemap komt terug. Herstel ook de bijbehorende eerder geëxporteerde Lua op de controller en controleer de programmanaam en de actieve tabel. De HMI-back-up bevat geen back-up van de controller. Ook de vervangen versie blijft bewaard. Start daarna de dienst zelf en controleer de status. De afzonderlijke lokale identiteit blijft bewaard voor een volgende update.

## Offline controles

```bash
python3 -IB controles/test_install.py
texlua controles/lua-proces.lua
texlua controles/klok.lua
bash check.sh --test-concurrency=1 controles/*.test.mjs controles/laat-bericht.mjs controles/order-keten.mjs
```

De gecombineerde orderproef vereist texlua op het zoekpad. De Python-tests gebruiken tijdelijke mappen. De Lua-proef werkt met texlua of Lua 5.3/5.4. Ze draait de scanner en de orderverwerking uit de controllerbron met gemodelleerde signalen, klok en bewegingen. De netwerkstart en fysieke bewegingen vallen buiten die proef. De Node-tests gebruiken onder meer een gemodelleerde FR5, M31 en N9. Het shellscript vereist Bubblewrap en een systeeminstallatie van Node. Testgegevens worden niet met de HMI geïnstalleerd.
