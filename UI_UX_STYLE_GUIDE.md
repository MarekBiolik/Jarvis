# Instrukcja projektowania interfejsów

## 1. Cel i charakter

Projektuj profesjonalne, nowoczesne i czytelne interfejsy do pracy z informacjami.
Styl jest techniczny, uporządkowany i spokojny. Jego charakter tworzą białe
powierzchnie, mocna typografia, skala neutralnych szarości, jeden żywy błękitny
akcent oraz konsekwentnie zaokrąglone formy.

- Najpierw ustal najważniejsze zadanie użytkownika i podporządkuj mu układ.
- Wyróżnij jeden główny punkt wejścia i jedną główną akcję w danym obszarze.
- Buduj hierarchię rozmiarem, grubością tekstu i odstępami; kolor stosuj oszczędnie.
- Pokazuj tylko tekst, który pomaga zrozumieć widok, podjąć decyzję lub rozwiązać
  problem. Nie dodawaj opisów powtarzających oczywistą zawartość.
- Zaawansowane opcje i szczegóły pokazuj po świadomym działaniu użytkownika.
- Zachowuj istniejące funkcje i przepływy danych, jeśli zmiana ich nie wymaga.

## 2. Paleta

Kolory interfejsu mają pochodzić wyłącznie z poniższej palety. Nie zmieniaj
wartości akcentu ani nie zabarwiaj neutralnych szarości.
Kolory zdjęć i systemowe ustawienia wymuszonego kontrastu są poza tą regułą.

| Rola | Kolor | RGB |
|---|---|---|
| Błękit akcentowy | `#59CEF8` | 89, 206, 248 |
| Biały | `#FFFFFF` | 255, 255, 255 |
| Grafit ciemny | `#161616` | 22, 22, 22 |
| Grafit | `#3C3C3C` | 60, 60, 60 |
| Szary średni | `#7E7E7E` | 126, 126, 126 |
| Szary jasny | `#B0B0B0` | 176, 176, 176 |
| Jasnoszary | `#DCDCDC` | 220, 220, 220 |

- W jasnym motywie dominują białe powierzchnie, ciemny tekst i niewielka liczba
  błękitnych akcentów. Akcent służy głównej akcji i wybranym elementom nawigacji.
- Ciemny motyw jest osobną adaptacją tych samych kolorów: grafitowe tło i panele,
  jasny tekst, ten sam błękitny akcent. Nie uzyskuj go przez odwrócenie jasnego widoku.
- Nie używaj dodatkowych barw do statusów, wykresów ani dekoracji. Rozróżniaj je
  etykietą, ikoną, kształtem lub wzorem; nigdy samym kolorem.
- Zestawienie bieli z akcentem ma kontrast tylko **1,81:1**. Nie używaj białego
  tekstu ani znaczących białych ikon na akcencie, ani tekstu w kolorze akcentu na bieli.
  Na powierzchniach w kolorze akcentu stosuj grafit `#161616`: **10,00:1**.
- Przycisk w kolorze akcentu na białym tle musi mieć widoczną grafitową obwódkę, ponieważ
  samo wypełnienie akcentem nie odróżnia się dostatecznie od bieli.
- `#7E7E7E` na `#DCDCDC` ma jedynie **2,96:1**. Nie używaj tej pary do
  obramowań pól, ikon ani innych elementów, których rozpoznanie jest konieczne.
  Delikatne linie mogą być dekoracyjne, ale nie mogą być jedyną wskazówką.

## 3. Tokeny do wdrożenia

Poniższy blok jest samowystarczalnym punktem startowym. W komponentach używaj
tokenów semantycznych zamiast wpisywać kolory i wymiary ponownie. Nie generuj
dodatkowych odcieni ani nie zmieniaj palety dla stanów.

```css
:root {
  --palette-accent: #59CEF8;
  --palette-white: #FFFFFF;
  --palette-gray-900: #161616;
  --palette-gray-700: #3C3C3C;
  --palette-gray-500: #7E7E7E;
  --palette-gray-300: #B0B0B0;
  --palette-gray-100: #DCDCDC;

  --font-sans: "Roboto", Arial, sans-serif;
  --font-display: "Saira", "Roboto", Arial, sans-serif;
  --font-mono: "Roboto Mono", ui-monospace, monospace;
  --font-weight-regular: 400;
  --font-weight-medium: 500;
  --font-weight-display: 600;
  --font-weight-bold: 700;

  --text-xs: 0.75rem;
  --leading-xs: 1rem;
  --text-sm: 0.8125rem;
  --leading-sm: 1.125rem;
  --text-base: 0.875rem;
  --leading-base: 1.25rem;
  --text-md: 1rem;
  --leading-md: 1.5rem;
  --text-lg: 1.125rem;
  --leading-lg: 1.625rem;
  --text-xl: 1.375rem;
  --leading-xl: 1.75rem;
  --text-2xl: 1.75rem;
  --leading-2xl: 2.125rem;
  --text-3xl: 2.25rem;
  --leading-3xl: 2.5rem;

  --space-0: 0;
  --space-0_5: 2px;
  --space-1: 4px;
  --space-1_5: 6px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;
  --space-8: 32px;
  --space-10: 40px;
  --space-12: 48px;
  --space-16: 64px;

  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --radius-xl: 16px;
  --radius-full: 9999px;
  --icon-sm: 20px;
  --icon-md: 24px;
  --focus-width: 2px;
  --focus-offset: 2px;
  --duration-instant: 80ms;
  --duration-fast: 150ms;
  --duration-base: 200ms;
  --control-h: 36px;
  --row-h: 44px;
}

:root,
[data-theme="light"] {
  color-scheme: light;
  /* contrast: --color-text on --color-bg, --color-text on --color-surface,
               --color-text on --color-surface-subtle,
               --color-text-muted on --color-surface,
               --color-text-muted on --color-surface-subtle,
               --color-link on --color-surface,
               --color-on-primary on --color-primary,
               --color-disabled-text on --color-disabled-bg,
               --color-selection-text on --color-selection,
               --color-border-strong on --color-surface >= 3,
               --color-border-strong on --color-surface-subtle >= 3,
               --color-primary-border on --color-surface >= 3,
               --color-primary-border on --color-surface-subtle >= 3,
               --color-primary-border on --color-primary >= 3,
               --color-focus-ring on --color-bg >= 3,
               --color-focus-ring on --color-surface-subtle >= 3,
               --color-focus-on-primary on --color-primary >= 3 */
  --color-bg: var(--palette-white);
  --color-surface: var(--palette-white);
  --color-surface-subtle: var(--palette-gray-100);
  --color-text: var(--palette-gray-900);
  --color-text-muted: var(--palette-gray-700);
  --color-link: var(--palette-gray-900);
  --color-border: var(--palette-gray-100);
  --color-border-strong: var(--palette-gray-700);
  --color-primary: var(--palette-accent);
  --color-on-primary: var(--palette-gray-900);
  --color-primary-border: var(--palette-gray-900);
  --color-focus-ring: var(--palette-gray-900);
  --color-focus-on-primary: var(--palette-gray-900);
  --color-disabled-bg: var(--palette-gray-100);
  --color-disabled-text: var(--palette-gray-700);
  --color-selection: var(--palette-gray-100);
  --color-selection-text: var(--palette-gray-900);
}

[data-theme="dark"] {
  color-scheme: dark;
  /* contrast: --color-text on --color-bg, --color-text on --color-surface,
               --color-text on --color-surface-subtle,
               --color-text-muted on --color-surface,
               --color-text-muted on --color-surface-subtle,
               --color-link on --color-surface,
               --color-on-primary on --color-primary,
               --color-disabled-text on --color-disabled-bg,
               --color-selection-text on --color-selection,
               --color-border-strong on --color-bg >= 3,
               --color-border-strong on --color-surface >= 3,
               --color-primary on --color-bg >= 3,
               --color-primary on --color-surface >= 3,
               --color-primary-border on --color-primary >= 3,
               --color-focus-ring on --color-bg >= 3,
               --color-focus-ring on --color-surface >= 3,
               --color-focus-on-primary on --color-primary >= 3 */
  --color-bg: var(--palette-gray-900);
  --color-surface: var(--palette-gray-700);
  --color-surface-subtle: var(--palette-gray-900);
  --color-text: var(--palette-white);
  --color-text-muted: var(--palette-gray-300);
  --color-link: var(--palette-white);
  --color-border: var(--palette-gray-500);
  --color-border-strong: var(--palette-gray-300);
  --color-primary: var(--palette-accent);
  --color-on-primary: var(--palette-gray-900);
  --color-primary-border: var(--palette-gray-900);
  --color-focus-ring: var(--palette-white);
  --color-focus-on-primary: var(--palette-gray-900);
  --color-disabled-bg: var(--palette-gray-700);
  --color-disabled-text: var(--palette-gray-300);
  --color-selection: var(--palette-gray-700);
  --color-selection-text: var(--palette-white);
}

[data-density="compact"] {
  --control-h: 30px;
  --row-h: 34px;
}
```

Jasny motyw jest domyślny. Jeśli aplikacja obsługuje motywy, ustaw
`data-theme="light"` lub `data-theme="dark"` na elemencie głównym. Zachowuj wybór
użytkownika, a przy jego braku uwzględnij preferencję systemu. Ustaw motyw przed
pierwszym wyświetleniem, aby uniknąć błysku niewłaściwego tła.

## 4. Typografia

- **Główne tytuły:** Saira w grubości 600 — techniczny krój o prostokątnych,
  łagodnie zaokrąglonych literach. Wyraźnie większy i cięższy niż treść; używaj go
  oszczędnie, przede wszystkim w tytułach widoków.
- **Pozostały interfejs:** Roboto Regular dla tekstu, Medium dla etykiet i
  przycisków, Bold dla silnego wyróżnienia. Tekst nie powinien być zbyt cienki
  przy małych rozmiarach.
- Saira (SIL OFL) i Roboto (Apache 2.0) są otwarte; dołącz je lokalnie zamiast
  ładować z zewnętrznych serwerów, zwłaszcza w aplikacjach offline. Gdy font nie
  jest dostępny, zastosuj Roboto, a następnie Arial.
- Kod i identyfikatory mogą używać kroju o stałej szerokości. Liczby w tabelach i
  licznikach ustaw z `font-variant-numeric: tabular-nums`.
- Dla tekstu czytanego ogranicz szerokość wiersza do około 45–80 znaków. Zachowaj
  skalowanie czcionek i czytelność przy powiększeniu.
- Pisz zwięźle i naturalnie. Przycisk powinien nazywać czynność, np. „Zapisz zmiany”,
  a komunikat błędu wskazywać możliwy następny krok.

## 5. Układ, kształty i ikony

- Stosuj siatkę opartą na skali 4 px. Odstępy wewnątrz grup są mniejsze niż
  odstępy między grupami; najczęściej używaj 8, 12, 16, 24 i 32 px.
- Wyrównuj nagłówki, etykiety, pola i treść do wspólnych linii. Nie zamykaj
  każdego fragmentu w osobnej karcie; przestrzeń i delikatne separatory często
  wystarczą.
- Używaj promieni: 6 px dla drobnych elementów, 8 px dla kontrolek, 12 px dla
  paneli i 16 px dla większych powierzchni. Zachowaj spójność zagnieżdżeń.
- Zaokrąglony element w kolorze akcentu może wyróżniać aktywną pozycję nawigacji lub
  główną akcję. Nie buduj z podstawowych kształtów znaków ani logotypów.
- Ikony powinny być proste, pełne i zaokrąglone, w jednej rodzinie i jednolitym
  rozmiarze 20 lub 24 px; odpowiednim punktem wyjścia są Material Symbols Rounded
  z wypełnieniem. Ważne ikony mają dostępne nazwy, a ich kontrast wynosi co
  najmniej 3:1. Przyciski z samą ikoną mają nazwę dostępną i podpowiedź.
- Zdjęcia, jeżeli są potrzebne, powinny być ostre, spokojne i niezagracone,
  na jasnym lub neutralnym tle, z delikatnie zaokrąglonymi rogami.
- Unikaj gradientów, neonowych poświat, przezroczystego szkła, ozdobnych ilustracji
  bez funkcji, nadmiaru cieni, wielkich pustych kart i emoji zamiast ikon.

## 6. Komponenty i stany

| Element | Zasady |
|---|---|
| Główny przycisk | Wypełnienie akcentem, grafitowy tekst i grafitowa obwódka; jedna główna akcja na obszar. |
| Drugi przycisk | Neutralne tło, czytelna obwódka i tekst; mniejszy nacisk niż główna akcja. |
| Akcja nieodwracalna | Jednoznaczna etykieta i ikona; rozdziel ją od pozostałych akcji. Zapewnij cofnięcie lub potwierdzenie, gdy jest potrzebne. |
| Pole formularza | Trwała, powiązana etykieta; przykład nie zastępuje etykiety. Błąd opisuj tekstem przy polu i zachowuj wpisaną wartość. |
| Nawigacja | Widoczna bieżąca lokalizacja; ikona i etykieta. Wybrany element wyróżnij także kształtem lub znacznikiem. |
| Tabela | Czytelne nagłówki, logiczne sortowanie, wyrównane liczby, filtry z widocznym stanem i dostępne z klawiatury akcje wierszy. |
| Status | Ikona lub kształt oraz jednoznaczna etykieta, np. „Gotowe” lub „Wymaga uwagi”; znaczenie nie zależy od koloru. |
| Okno dialogowe | Używaj do skoncentrowanej decyzji; przenieś do niego fokus, obsłuż zamknięcie i przywróć fokus po zamknięciu. |

Każda kontrolka potrzebuje stanów: domyślnego, wskazania, naciśnięcia, widocznego
fokusu, niedostępności oraz — jeśli dotyczy — ładowania, wyboru i błędu. Wskazanie
i naciśnięcie można pokazać zmianą grubości obwódki lub podkreśleniem bez zmiany
koloru wypełnienia. Zachowaj rozmiar elementu, aby stan nie przesuwał układu.
Powód niedostępności, gdy nie jest oczywisty, podaj w tekście dostępnym także z
klawiatury.

Fokus musi mieć obwódkę co najmniej 2 px, widoczną także na przycisku w kolorze akcentu.
W ciemnym motywie użyj grafitowego wewnętrznego obrysu przy akcencie i jasnego
zewnętrznego obrysu na ciemnym tle. Sprawdź kontrast obu z sąsiednimi kolorami.

Dla danych zaprojektuj stany: ładowanie, brak danych, brak wyników filtra, błąd z
możliwością ponowienia, dane nieaktualne oraz poprawną zawartość. Uwzględnij długi
tekst, przepełnienie i wąskie okna. Każde działanie powinno dawać szybką informację
zwrotną; dłuższe operacje pokazują postęp i, jeśli to możliwe, opcję anulowania.
Informację o aktualności pokazuj wtedy, gdy wpływa na decyzję użytkownika.

## 7. Dostępność i interakcja

- Cel: WCAG 2.2 AA. Kontrast zwykłego tekstu wynosi co najmniej 4,5:1, dużego
  tekstu (od 24 px lub od 18,66 px w pogrubieniu) co najmniej 3:1, a znaczących
  ikon, granic kontrolek i wskaźników fokusu co najmniej 3:1 względem sąsiednich
  kolorów.
- Obsłuż całą główną ścieżkę klawiaturą. Fokus nie może znikać ani być zasłaniany;
  kolejność przejścia powinna odpowiadać strukturze widoku.
- Używaj semantycznych elementów, powiązanych etykiet formularzy i poprawnych
  nazw dostępnych. Informacje o błędach i asynchronicznym wyniku udostępniaj
  technologiom asystującym.
- Elementy dotykowe powinny mieć cel co najmniej 24 × 24 CSS px lub wymagany
  odstęp od sąsiadów; dla dotyku preferuj około 44 × 44 px.
- Zapewnij działanie przy powiększeniu 200% i sprawdź dostosowanie treści przy
  wąskiej szerokości. Szerokie tabele mogą przewijać się we własnym kontenerze.
- Zapewnij alternatywę dla przeciągania, obsługuj systemowy tryb wysokiego
  kontrastu i ogranicz ruch przy `prefers-reduced-motion`.
- Ruch służy informacji, nie dekoracji. Krótkie przejścia powinny mieścić się
  zwykle w 80–200 ms; nie przesuwaj treści ani nie animuj stale danych.

## 8. Dane i końcowa kontrola

- W przykładach, dokumentacji i makietach używaj danych syntetycznych, np.
  „Element 12”, „8 zadań” i „Wymaga uwagi”. Nie umieszczaj w nich rzeczywistych
  nazw organizacji, produktów, klientów, osób, adresów, identyfikatorów, zrzutów
  ani wewnętrznych odnośników. Nie kopiuj cudzych znaków, zdjęć lub plików fontów.
- Przed przekazaniem wyniku sprawdź oba motywy, zastosowaną paletę, kontrast
  rzeczywistych par kolorów, komplet stanów, długie treści i zgodność komponentów.
- Przejdź główny scenariusz bez myszy, sprawdź widoczność fokusu, powiększenie,
  ograniczony ruch i dostępne nazwy kontrolek.
- Jeśli wdrażasz zmianę, uruchom właściwe dla projektu kontrole i obejrzyj
  rezultat w docelowych rozmiarach. Wyraźnie zaznacz, czego nie udało się sprawdzić.
