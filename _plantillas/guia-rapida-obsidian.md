# Chuleta Rápida de Markdown para Obsidian

No necesitas memorizar código. En **Obsidian**, activa el modo **Vista en vivo** (*Live Preview*) y usa esta guía de referencia cuando la necesites:

## 1. Estructura básica
- `# Título principal`
- `## Subtítulo` / `### Sección`
- `**negrita**` (`Ctrl + B`) · `*cursiva*` (`Ctrl + I`)
- `- elemento` (lista con viñetas)
- `- [ ] tarea pendiente` (casilla interactiva)
- `> [!NOTE] Nota` o `> [!TIP] Consejo` (recuadros destacados)

## 2. Conectar apuntes e imágenes (lo más útil de Obsidian)
- **Enlazar a otra materia o tema:** `[[apuntes]]` o `[[04-Nutricion-Vegetal/apuntes|Nutrición Vegetal]]`
- **Incrustar un PDF o imagen de Samsung Notes:** `![[nombre-archivo.pdf]]` o `![[diagrama.png]]`
- **Etiquetas rápidas:** `#examen`, `#duda`, `#formula`, `#guia-1`

## 3. Fórmulas matemáticas (LaTeX)
- En la misma línea: `$V_0 = \frac{kQ}{r_0}$`
- Centrada en bloque:
  ```latex
  $$
  r_n = \frac{kQ}{V_0 - 100n}
  $$
  ```
