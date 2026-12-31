# R37 op de mini-pc

**Versie 3.7.1-minipc.4 is in simulatie getest. Er is niets op de cel geïnstalleerd.** De Lua in deze HMI is gelijk aan de [uitlezing van de FR5 op 31 december](https://github.com/daanlangelaan/Fairino-robotcel-hmi-v1/blob/c9fc6b66f43a8c1cd1265479856543f8b90a932c/MiniPC-R37/README.md). De oude HMI-kopie met hash 6730718a is vervangen. Daarvoor is geen robotupload nodig. De simulatie van het proces en de tests van de stationsverbinding staan hieronder.

De installatieprocedure wisselt uitsluitend de HMI. De [lokale productieoverdracht](HMI/hmi/r37-local-production.mjs) gebruikt het bestaande toezichtvenster van de mini-pc. De losse stationsdienst hoeft voor die route niet te worden geïnstalleerd. Dit pakket ondersteunt één lokaal bewaakte order per sessie. De Q4-klok van de bestaande Lua is beperkt tot 180 seconden, inclusief het instellen van het aantal en de orderafsluiting. De bediening op de fysieke cel is nog niet beproefd.

Dit is een update voor een bestaande installatie. Begin met de controle. Deze leest het lokale profiel en de pakketbestanden. Ze bedient de machine niet. De bestanden in de hoofdmap van de repository horen bij een oudere HMI. Gebruik uitsluitend de map R37 van deze branch.

## 1 · Controleren

Voer dit uit op de mini-pc. Bij een al uitgepakte download volstaat de stap vanaf de map R37.

```bash
git clone --single-branch --branch codex/r37-mini-pc https://github.com/daanlangelaan/Fairino-robotcel-hmi-v1.git r37-update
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

## Een nieuwe export vergelijken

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

Ga na een geslaagde installatie verder. Bewaar de afgedrukte herstelopdracht.

```bash
sudo systemctl start fairino-hmi.service
python3 -I minipc.py status
```

De statusopdracht leest één lokaal HMI-bericht. Controleer versie 3.7.1-minipc.4, de verbindingen en de actieve fase. Bij een opstartfout geeft `sudo journalctl -u fairino-hmi.service -n 40 --no-pager` de lokale fout. Verwijder geen openstaande registraties.

## 3 · Bediening

Op de bedienpagina staat onder **Ingebruikname** welke bron of terugmelding ontbreekt. De kastknoppen werken met dezelfde afzonderlijke bevestigingen en teruglezingen als in R37. Er is geen automatische opdracht bij opstarten, vernieuwen of verbindingsherstel.

Het lokale toezichtvenster opent via de bestaande terminal op de mini-pc.

```bash
sudo /usr/bin/dash /opt/fairino-robotcel-hmi/hmi/n9-ei-local.sh
```

Het venster toont een verklaring die past bij de gemeten toevoer. Bevestig die uitsluitend als de beschreven toestand ter plaatse klopt. DI12 zit vóór V1. Een gemeten hoge SI/ACT bij het starten van de HMI geeft geen bestaande ventielsessie terug. De onderhoudsbediening hoort bij de in dezelfde sessie bevestigde Wieland Start. Het sluiten van het venster is geen stopopdracht.

### Eén lokale productieorder

De HMI neemt de geladen Lua en de punttabel niet over van een andere installatie. De [bestandscontrole](HMI/hmi/r37-fr5-files.mjs) vraagt de bestanden op via de bestaande FR5-verbinding en vergelijkt ze byte voor byte met het manifest. De naam van een opgevraagd bestand bewijst op zichzelf niet dat deze tabel actief is. Controleer de actieve tabel en de controllerconfiguratie lokaal. De operator bevestigt die gegevens, de exclusieve bediening en de volgende koppelingen bij de orderaanvraag.

| Gegeven | Verwachting van de meegeleverde Lua |
|---|---|
| Programma en punten | FR 3.9.5, `R37_AUTO.lua`, actieve `point_table_R37_ALL_VM.db`, R37P001 t/m R37P110, gereedschap en werkstuk 0 |
| Koppeling | Socket 0 van de FR5 naar de mini-pc op poort 18737, Modbus unit 1, HR103 als AI3, Modbus_0 naar M31. De HMI gebruikt het bestaande netwerkprofiel. Geen andere schrijver voor deze opdrachten. |
| AO | Retour van `ModbusSlaveWriteAO`, een van `one`, `true` of `void` |
| DO | Retour van `ModbusSlaveWriteDO`, een van `one`, `true` of `void` |
| M | Retour van `ModbusMasterWriteDO`, een van `true` of `void` |

`one` betekent precies één getal 1. `true` betekent precies één booleaanse waarde true. `void` betekent nul retourwaarden. Eén expliciete nil is iets anders. De drie waarden horen bij de Lua-functies op de geïnstalleerde controller. Ze zijn in de beschikbare export onbekend. Gebruik bestaande meetgegevens of de bevestigde configuratie van deze controller. Als M een getal teruggeeft, ondersteunt de huidige Lua dat profiel niet. De testwaarden zijn geen invuladvies.

1. Begin in dezelfde lokale onderhoudssessie na bevestigde **Wieland Start**. De HMI controleert onder meer P001 in stilstand met gestopt programma, N9, de vrije procesuitgangen, de eindstanden, DI13 en voorraad. Er vindt geen automatisch aanrijden van P001 plaats.
2. De invoervorm in het toezichtvenster is `PRODUCTIE n AO DO M`. Vervang n door het aantal en de drie letters door de vastgestelde retourtypen. Deze keuze geeft de handbediening over. Na de bestandscontrole meldt de HMI dat ze op de FR5 wacht. Een onderbroken overdracht geeft geen automatische herstart.
3. Het openen van de verbinding vanuit de geladen Lua blijft een handmatige programmastart op de FR5 volgens de lokale inbedrijfstellingsprocedure. De HMI geeft geen opdracht voor moduswisseling, inschakeling van de aandrijvingen of ProgramRun. De serienummers van de frames, actuele stilstand in AUTO op P001 en de terugmeldingen worden afzonderlijk gecontroleerd.
4. Controleer het aantal in de HMI. Stel het in als het afwijkt. Een al kloppend aantal met verse bevestiging hoeft niet opnieuw geschreven te worden. De HMI vergelijkt HR100 met IR103 en volgt HR101 en IR105. Bij een ander aantal blijft de startkeuze uit.
5. Met `VRIJ n` in hetzelfde venster bevestigt de operator de bewegingsvrijgave voor die specifieke order. Pas **Start productie** en de bevestiging in de HMI vragen de order aan via CO100. De [startaanvraag](HMI/hmi/r37-start-edge.mjs) controleert hoog en laag op dezelfde Modbus-verbinding. Alleen nieuwe terugmeldingen van de FR5 bevestigen de lopende cyclus. Bij ontbrekende bevestiging volgt geen herhaling. Controleer dan de fysieke toestand en de werkelijke CO100-stand.
6. De HMI toont de resterende Q4-tijd. De teller begint bij de klokstart en loopt ook tijdens het wachten op een order. Het toegestane aantalsbereik zegt niets over het aantal producten dat binnen die tijd past. De software voorspelt de cyclusduur niet. **Stop na cyclus** is een aparte procesopdracht. Na afsluiting vervalt deze eenmalige sessie. Er is geen automatische vervolgbatch of terugschakeling naar onderhoud. Sluiten van het venster of verlopen van de klok is geen machine-stop.

De lokale koppeling gebruikt de bestaande referentie voor P001, een tolerantie van 0,02 graden, opeenvolgende statusframes met tellerstap 1, een maximale frameleeftijd van 200 ms en een segmenttijd van 3000 ms. De bewegingsaanroep verwacht één numerieke retourwaarde. Dit zijn instellingen uit het stationsmodel. Bevestig de geschiktheid voor de fysieke controller en het traject. De toepassingssoftware en deze tijden vervullen geen veiligheidsfunctie.

### Normale toegang na Stop in de simulatie

Deze proef begint met een door dezelfde lokale onderhoudssessie bevestigde Wieland Start. Het model houdt DO16 en de toevoermelding DI12 hoog. De werkelijke K1-contactstand en de druk achter V1 blijven onbekend. Deze route is geen energie-isolatie.

1. Na Wieland Stop controleert de HMI de stopecho en de terugname van de aanvraag, het stopgeheugen, SI en ACT uit en de retouren I11, I12, I14 en I15. De FR5-stilstand en het oorspronkelijke lokale toezicht blijven bewaakt. Procesuitgangen moeten vrij zijn.
2. **Toegang aanvragen** is een aparte keuze. De HMI vraagt DO11 aan en volgt I8, de wachttijd van vijf seconden, KU, I13 en S1. De HMI schakelt het slot niet rechtstreeks. Geen automatische terugname bij een onzekere uitkomst.
3. Bij een open passieve deur vervalt de keuze voor vergrendelen. Na het sluiten van beide deuren vraagt **Deur vergrendelen** een afzonderlijke bevestiging van de vrije slotzone. De HMI trekt DO11 terug en controleert de retouren. De stop blijft staan.
4. **Reset** en **Wieland Start** zijn afzonderlijke keuzes. In deze sessie kan de reset met toevoer vóór V1 plaatsvinden. De reset geeft geen startpuls. Pas na een nieuwe bevestigde Start komt onderhoud opnieuw beschikbaar.

De vorige route met fysiek afgesloten lucht en een nieuwe lokale bevestiging blijft beschikbaar. Een achtergebleven procesuitgang of een onbevestigde opdracht wordt niet gewist. De grijper toont DI3, DI4 en DI5 apart. Een uitgangsterugmelding bewijst geen grip.

## Herstel

Zet de cel buiten bedrijf, sluit het toezichtvenster en stop de dienst. Gebruik de bij het installeren getoonde opdracht met de werkelijke back-upnaam. De vorige applicatiemap komt terug. Ook de vervangen versie blijft bewaard. Start daarna de dienst zelf en controleer de status. De afzonderlijke lokale identiteit blijft bewaard voor een volgende update.

## Offline controles

```bash
python3 -IB controles/test_install.py
texlua controles/lua-proces.lua
bash check.sh --test-concurrency=1 controles/*.test.mjs controles/laat-bericht.mjs controles/order-keten.mjs
```

De gecombineerde orderproef vereist texlua op het zoekpad. De Python-tests gebruiken tijdelijke mappen. De Lua-proef werkt met texlua of Lua 5.3/5.4. Ze draait de scanner en de orderverwerking uit de controllerbron met gemodelleerde signalen, klok en bewegingen. De netwerkstart en fysieke bewegingen vallen buiten die proef. De Node-tests gebruiken onder meer een gemodelleerde FR5, M31 en N9. Het shellscript vereist Bubblewrap en een systeeminstallatie van Node. Testgegevens worden niet met de HMI geïnstalleerd.
