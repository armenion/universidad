# Sincronización Automática de Ejercicios con el Panel Universitario

Cuando el usuario envíe un problema o ejercicio (especialmente de los cursos de la **UMG**: Cálculo I, Trigonometría, Termodinámica, Estadística Inferencial o Diseño Curricular) para que se lo resuelvas o expliques paso a paso:

1. **Pregunta primero por Curso y Guía (si no los indicó):**
   - Los cursos de la UMG se organizan por **guías semanales** (1 tarea/guía por semana en cada curso).
   - Si el usuario **no especificó** en su mensaje **de qué curso es** y **de qué guía/semana es** (por ejemplo: *Guía 1*, *Guía 2*, etc.), **pregúntale brevemente** ambos datos antes de guardarlo en la app (puedes resolverle la duda si es urgente, o confirmar curso y guía para archivarlo en el lugar exacto).
   - Si ya indicó el curso y la guía (por ejemplo: *"Cálculo I, Guía 3"*), guárdalo directamente sin preguntar de más.

2. **Guarda la resolución animada automáticamente en la app web** ejecutando:
   ```bash
   python3 /home/jairomendez/Documentos/Universidad/_sistema/agregar_ejercicio.py <<'EOF'
   { ... }
   EOF
   ```
   (El panel web detecta cambios en `_sistema/data.json` automáticamente y muestra el nuevo ejercicio en vivo).

3. **Esquema JSON obligatorio**:
   - `cursoId`:
     - `mat-calculo` (Desarrollo de la Competencia Cálculo I)
     - `mat-trigonometria` (Desarrollo de la Competencia Trigonométrica)
     - `mat-termodinamica` (Desarrollo de la Competencia Termodinámica)
     - `mat-estadistica` (Estadística Inferencial)
     - `mat-diseno` (Diseño Curricular y Planeamiento Educativo)
     - `agro-suelos`, `agro-herramientas`, `agro-agroquimicos`, `agro-nutricion`, `agro-fisiologia`
   - `guia`: cadena con el número o nombre de guía/semana (ej. `"Guía 1"`, `"Guía 2"`, `"Semana 4"`).
   - `tema`: título corto del tema
   - `enunciado`: problema completo
   - `categoria`: `"calculo"`, `"geometria"` o `"fisica"`
   - `pasos`: arreglo de pasos. Cada paso tiene `titulo`, `explicacion`, `formula` (LaTeX) y `visual`:
     - **Para transformaciones algebraicas/despejes/derivadas paso a paso (estilo Photomath):** usa `"tipo": "algebra"` con `accion` (verbo corto), `accionDetalle`, `origenTokens` (`[{ "texto", "rol": "foco"|"secundario"|"exito"|"op"|"normal", "id"? }]`), `conexiones` (`[{ "desde", "hasta", "color", "delayMs" }]`), `resultadoTokens` (`[{ "texto", "rol", "delayMs" }]`) y `etiqueta`.
     - **Para gráficas cartesianas, geometría o diagramas físicos:** usa `"tipo": "funcion"` (con `xMin, xMax, yMin, yMax, curva, curvaLabel, puntos, rectas, etiqueta`), `"geometria"` (`segmentos, circulos, puntos, etiqueta`) o `"fisica"` (`vectores, puntos, etiqueta`).
   - `respuestaFinal`: resultado final claro.
