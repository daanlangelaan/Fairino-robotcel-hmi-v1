# R37 · testverslag van 31 december 2026

**Versie 3.7.1-minipc.3** heeft de softwareproeven hieronder doorlopen. De bestaande HMI heeft nu een aparte deurroute na een lokaal bevestigde onderhoudsstop. De fysieke productieoverdracht is nog niet rond. Geen wijziging aan de mini-pc, robot of Wieland. De cijfers in de map `simulatie` zijn van de vorige versie.

## Wat de tests hebben aangetoond

| Proef | Resultaat |
|---|---|
| [Toegang na Stop](controles/minipc.test.mjs) | Zonder stationsdienst met lokaal toezicht, DO16 en DI12 hoog. Na bevestigde Stop en een aparte deurvraag volgden I8, de vijf seconden wachttijd en KU. S2 open maakte de eerdere vergrendelkeuze ongeldig. Na opnieuw sluiten en afzonderlijk vergrendelen bleef de Stop staan. Reset hield SI en ACT uit. Een nieuwe Start gaf de onderhoudskeuzes terug. |
| [Onderbroken deurvraag](controles/deur.test.mjs) | Onder meer Stop aan de timergrens, afwijkende retouren, uitval van toezicht en een veranderde toevoermelding. Geen herhaling of automatische intrekking van DO11. |
| [Order via de stationsdienst en de Lua](controles/order-keten.mjs) | Eén gesimuleerde order na onderhoud op P001. De HMI gebruikt de stationsdienst in het geheugen. Een testproces voert de order uit via de scanner en procescode uit de geëxporteerde Lua. De HMI ziet de actieve cyclus en beide eindmetingen. De test weigert een tweede start met dezelfde keuze. Het FR5-transport, de stationsbron en de aandrijvingen zijn gemodelleerd. |
| [HMI en stationsdienst](controles/station-service.test.mjs) | De bestaande schermcode verwerkt de keuze voor toegang vóór reset. DO11 wordt in het model één keer hoog gevraagd. De HMI volgt I8, KU, de relaisretour en de deuren. Na een afzonderlijke bevestiging van de slotzone is vergrendelen beschikbaar. DO11 gaat één keer laag en de toestand keert terug naar vóór reset. |
| [Onderhoud en productie](controles/minipc.test.mjs) | Start met toevoer, grijper dicht en open, Stop, opnieuw bevestigde isolatie, Reset en een nieuwe Start. Een aparte proef draagt de bediening vanuit onderhoud op R37P001 over aan een gemodelleerde programmahouder. Er blijft geen ventielkeuze over. Overdracht start geen order. |
| [Productiestart](controles/productie.test.mjs) | De order, het bevestigde aantal, de startkeuze en de terugmelding van de cyclus worden apart getest. Het stationsprotocol past bij een eenmalige startaanvraag en het antwoord van de gesimuleerde ontvanger. Geen fysieke startpuls getest. |
| [HMI en Lua](controles/controller.test.mjs) | De bron bouwt exact het bestand uit de [FR5-export](https://github.com/daanlangelaan/Fairino-robotcel-hmi-v1/blob/c9fc6b66f43a8c1cd1265479856543f8b90a932c/MiniPC-R37/controle/FR5-status.json). Alle 563 bewegingsopdrachten, inclusief soort, punt, snelheid en afronding, en de DI13-controles komen overeen met het HMI-baanoverzicht. |
| [Lua-proces](controles/lua-proces.lua) | Per aanvoercombinatie één order met één stuk. Twaalf orders voltooid met 563 gemodelleerde bewegingen en 192 opdrachten aan procesuitgangen. Voor alle twaalf ook drie afwijkingen op DI13 getest. Continu hoog stopt vóór de eerste beweging, continu laag bij R37P081 en bezet blijven na doorschuiven bij R37P086. Alle 36 afwijkingen gaven 212. |
| [Pakket en herstel](controles/test_install.py) | Tijdelijke mappen voor wisselen en terugzetten. Ook getest met een mislukte wissel, actieve dienst, openstaande registratie en afwijkende Lua of punttabel. Een extra record verbergt geen ontbrekende of gewijzigde punten. |

## Testomgeving en grenzen

117 Node-tests geslaagd, geen overgeslagen. Zeven Python-tests geslaagd. De Lua-proef is apart uitgevoerd met texlua. De Node-tests draaiden met geblokkeerde netwerksockets en tijdelijke bestanden. De weergavetests gebruiken de werkelijke functies van het bedienpaneel met een [beperkt model van de schermelementen](controles/paneel-model.mjs). Bij de vorige versie heeft een aparte lokale HTTP-proef met geblokkeerde uitgaande verbindingen het registeroverzicht en 24 schermbestanden gelezen. De twee systemd-units zijn statisch gecontroleerd in een tijdelijke mappenstructuur.

De proeven testen onderdelen die samenwerken, met vervangende signalen bij de grenzen. Er was geen volledige browserproef, botsingscontrole, actieve systemd-sessie of verbinding met de cel. De stationsbron voor automatische productie en de deurroute met uitgeschakelde voeding ontbreekt in de MiniPC-export. De normale toegangsroute na Stop is uitsluitend in het model beproefd. De testgegevens uit `controles` zijn geen onderdeel van de geïnstalleerde HMI.

Zie [de instructies voor de herhaalbare tests en lokale bestandsvergelijking](MINIPC.md).
