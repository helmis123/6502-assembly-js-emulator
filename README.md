# 6502 Assembly JS Emulator

Émulateur du processeur MOS 6502 entièrement en JavaScript, qui fonctionne directement dans le navigateur sans installation.

## Fonctionnalités

- Éditeur de code assembleur 6502 intégré
- Exécution complète ou pas à pas (Step)
- Affichage en temps réel des registres (A, X, Y, SP, PC) et des flags (N, V, B, D, I, Z, C)
- Visualisation de la mémoire
- Exemple de code inclus
- Détection des boucles infinies (> 100 000 instructions)
- Thèmes : sombre, clair, rétro

## Utilisation

Ouvrir `emulateur.html` dans un navigateur, écrire le code assembleur dans l'éditeur, puis :

- **Run** — assembler et exécuter le programme
- **Step** — exécuter instruction par instruction
- **Reset** — remettre à zéro les registres et la mémoire
- **Exemple** — charger un programme d'exemple

Le code est chargé à l'adresse `$0600`. La directive `ORG` permet de changer l'adresse de départ.

## Instructions supportées

| Catégorie | Instructions |
|-----------|-------------|
| Chargement / Stockage | LDA, LDX, LDY, STA, STX, STY |
| Transfert | TAX, TAY, TXA, TYA, TSX, TXS |
| Arithmétique | ADC, SBC, INC, DEC, INX, INY, DEX, DEY |
| Logique | AND, ORA, EOR, BIT |
| Comparaison | CMP, CPX, CPY |
| Décalage | ASL, LSR, ROL, ROR |
| Branchement | BEQ, BNE, BCC, BCS, BMI, BPL, BVC, BVS |
| Saut | JMP, JSR, RTS |
| Pile | PHA, PLA, PHX, PLX, PHY, PLY, PHP, PLP |
| Flags | CLC, SEC, CLI, SEI, CLD, SED, CLV |
| Divers | NOP, BRK |

## Exemple

```asm
ORG $0600

START:
    LDA #$05    ; A = 5
    STA $00     ; mem[$00] = A
    LDA #$0A    ; A = 10
    STA $01     ; mem[$01] = A
    LDA $00
    ADC $01     ; A = 5 + 10 = 15
    BRK
```
