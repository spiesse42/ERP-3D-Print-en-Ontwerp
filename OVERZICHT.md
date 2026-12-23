# Overzicht — open punten en ideeën

Bijgehouden tijdens de ontwikkeling. Wat hier staat is (nog) niet gebouwd.

## Nog af te werken (21-12-2026)

- **Klantenmappen op Google Drive** (gebouwd 16-12, PR #114) — David moet de koppeling nog maken:
  Apps Script volgens `tools/drive/LEESMIJ.md`, daarna add-on-opties `drive_script_url` en
  `drive_sleutel`. Daarna samen testen met een proefklant: verschijnt de map in **klanten**
  (Andere computers → 3D plezier) en op de pc? Nog niet getest: of Google een map mag aanmaken
  onder "Andere computers"; zo niet → andere aanpak zoeken.

## Gebouwd: oude aankoopfacturen opnieuw inlezen (23-12-2026)

- Inkoop → **Facturen in bulk**: een hele map PDF's in één keer; het ERP leest ze in de achtergrond
  en zet ze klaar per uitkomst (nieuw / al aanwezig, klopt / al aanwezig met verschillen / mogelijk
  al aanwezig / niet gelukt).
- **Zonder voorraad**: aankoop bewaard (prijzen, leverancier, PDF), status "Afgesloten", boekt
  niets in en telt niet als "nog te ontvangen". Inkoopprijs enkel bijgewerkt als het de recentste factuur is.
- **Vergelijken**: een factuur die al in het ERP staat, toont de verschillen; "verschillen overnemen"
  werkt prijzen/aantallen/regels bij zonder de voorraadaantallen te veranderen.

## Gebouwd: webshopbestellingen (07-10-2026)

- Verkoop → **Webshop**: het ERP haalt de betaalde bestellingen zelf op uit Supabase (geen
  wijziging aan de webshop, geen Netlify-build). Per regel het gekoppelde artikel, voorraad,
  gekozen kleur(en) en Bijprinten; "Verkoop maken" vult een nieuwe verkoop in en zet de
  bestelling op afgehandeld. Instellen: `supabase_url` + `supabase_key` in de add-on.

## Gebouwd: vaste producten (06-10-2026)

- Printregel per stuk + stuks per plaat, printprofiel per product, Bijprinten.
- Webshopproducten ophalen uit Sanity (Voorraad → Producten → Webshop ophalen): per product
  en maatvariant een artikel; Sanity blijft de bron voor naam, prijs en foto.
- Onderdelen per stuk (sleutelring, zakje…), afgeboekt bij de verkoop.
- Overzicht Producten: kost per stuk (geschat of gemeten), marge, voorraad, verkocht.

## Gebouwd: webshopbestelling → klant + dossier (25-10-2026)

- Verkoop → Webshop → "Klant + dossier maken": klant op e-mailadres (anders nieuw, adres enkel
  bij levering aan huis), klantdossier met per gekozen lijn een printregel uit het printprofiel
  (slicerbestand, filament van de kleur als het gekend is, webshopprijs als eindbedrag).
  Zonder profiel of artikel: regel + waarschuwing. "Verkoop maken" neemt het dossier als één regel.

## Gebouwd: nieuw product uit een run (25-10-2026)

- Run koppelen → "Nieuw product": artikel + printprofiel (tijd en filament van de plaat ÷ stuks)
  + dossier Voorraad met printopdracht; de run hangt eraan, bevestigen = stuks in voorraad.

## Gebouwd: letterbestellingen (29-10-2026)

- Klantfiche → Prijsafspraken (vaste prijs per artikel per klant, bv. € 1,75 per letter).
- Letterprofiel: Printprofiel → Uit slicerbestand → "Elke plaat is een letter" (letter uit de plaatnaam).
- Dossier → "Letters…": lijst per naam of per kleur plakken → controle (kleur → filament via
  het webshoppalet, onthouden) → printregels per letter × kleur. Tab Letters: per kleur met
  voortgang, inpaklijst per naam, afdrukken.

## Gebouwd: categorieën per aankoopregel (24-12-2026)

- Elke aankoopregel heeft één categorie (16 standaard: Filament, Onderdelen voor producten, Verpakking,
  Printeronderdelen, Gereedschap, Bureau & IT, Inrichting, Verzending, Software, Website, 3D-modellen,
  Verkoopkosten, Administratie, Aangekochte producten, Investeringen, Privé). Telt als voorraad, kost,
  investering of privé. Beheer: Inkoop → Categorieën (trefwoorden, archiveren, samenvoegen).
- Raden: zelf gekozen omschrijving (onthouden) → filament/artikel → trefwoorden → leverancier.
- Inkoop → Indelen: alle regels, filter "niet ingedeeld", per regel of in bulk, nieuwe categorie maken.
- Inlezen: Gemini stelt een categorie voor; past niets, dan een nieuwe naam → melding + "Aanmaken".
- Facturen in bulk: zip-export van Accountable in één keer (enkel Aankopen; dezelfde bestanden en
  dezelfde factuur twee keer worden herkend); PDF-previews van Accountable zonder Gemini;
  "Alle nieuwe inboeken".
- Financiën: aankopen per categorie; privé telt nergens mee.

## Gebouwd: workflow (24-12-2026)

- Startscherm **Vandaag**: printen per printer, runs te koppelen, filament te weinig, offertes
  (opvolgen na 7 dagen), leveren/afrekenen, onbetaald, webshop en facturen in bulk.
- Filament te weinig voor de open printopdrachten: badge bij de opdracht (Printopdrachten en
  dossier → Productie) en in Te bestellen ("nodig voor prints"). Open rollen tellen voor de helft.
- Inleeswachtrij: tijdelijke Gemini-fouten worden later automatisch opnieuw geprobeerd.

## Ideeën / later

- ~~Onderdelen bij een klantdossier dat een product print~~ — gebouwd 24-10 (prijs + levering).
- Kleur per bestelling: de webshop bewaart de gekozen kleur sinds 06-10 in
  `orders.items[].color` (webshop-PR "Kleurenpalet + kleurkeuze"); bij de koppeling
  meenemen naar de printopdracht (kleurenpalet in Sanity heeft per kleur ook het filament).

## Nazicht 24-10-2026 — voorstellen (nog niet gebouwd)

1. ~~Onderdelen afboeken bij afrekenen zonder pakbon~~ — gebouwd 24-10 (het geprinte deel gaat mee op de automatische pakbon).
2. ~~Printregel bewaren als printprofiel van het product~~ — gebouwd 24-10 (knop bij de printregel, slicerbestand mee).
3. ~~Voorraad → Mutaties: kolom "Bron"~~ — gebouwd 24-12.
4. ~~Eén kost per stuk~~ — gebouwd 24-10 (gemeten, anders geschat, anders zelf ingevuld; artikel, Artikelen, Producten).
5. ~~Productie → "Printers" hernoemen~~ — gebouwd 24-12 ("Printers nu").
6. ~~Webshopbestelling met een kleurkeuze → filament~~ — al gebouwd (11-10, één plaat); 24-12 ook bij producten met meerdere platen.
7. ~~Opruimen oude frontendbestanden~~ — gebouwd 24-12.
