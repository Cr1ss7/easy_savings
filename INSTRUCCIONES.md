Actúa como un desarrollador full-stack senior. Quiero que construyas conmigo, paso a paso, una aplicación web de presupuesto personal y educación financiera. Está basada en una plantilla de Excel que uso hoy (la describo abajo). Al principio solo la usaré yo, pero debe estar preparada para muchos usuarios en el futuro.

## 1. Objetivo
Crear un presupuesto mensual por usuario y comparar lo PREVISTO contra lo REAL en ingresos y gastos. Los cálculos se hacen solos y la app incluye herramientas de educación financiera. Los datos deben guardarse siempre en una base de datos en la nube y no perderse nunca.

## 2. Stack recomendado (gratis para empezar)
- Frontend y backend: Next.js (App Router) + TypeScript + Tailwind CSS + shadcn/ui.
- Base de datos e inicio de sesión: Supabase (PostgreSQL + Supabase Auth), con Row Level Security (RLS) para que cada usuario solo vea sus datos.
- Hosting: Vercel (plan gratuito), con despliegue automático desde GitHub.
- Validación: Zod. Gráficas: Recharts. Pruebas: Vitest para la lógica de cálculo.
- Escribe el código para que más adelante sea fácil migrar a AWS: Amplify u otro hosting, Cognito para el login y RDS/Aurora PostgreSQL. Para eso, aísla el acceso a datos en una capa de repositorio o servicios y no repartas llamadas a Supabase por los componentes.

## 3. Autenticación y usuarios
- Registro e inicio de sesión con correo y contraseña, recuperación de contraseña y verificación de correo.
- Rutas protegidas con middleware: sin sesión, todo redirige a /login.
- Tabla `profiles` (id = auth.users.id, nombre, moneda por defecto USD, fecha de creación).
- RLS activado en TODAS las tablas, con políticas `user_id = auth.uid()`.

## 4. Lógica de negocio (igual que mi Excel)
El presupuesto es MENSUAL (mes + año). Cada mes tiene:

### 4.1 Ingresos
Dos bloques: "Ingresos mensuales previstos" e "Ingreso mensual real". Cada bloque trae por defecto las líneas "Ingreso 1" e "Ingresos adicionales". El usuario puede renombrar, agregar o eliminar líneas.
- Total de ingresos previstos = suma de las líneas previstas.
- Total de ingresos reales = suma de las líneas reales.

### 4.2 Gastos: 12 categorías con estas partidas por defecto
Cada partida tiene: nombre, costo previsto, costo real y diferencia.
1. Alojamiento: Hipoteca o alquiler, Teléfono, Electricidad, Gas, Agua y alcantarillado, Televisión por cable, Recogida de residuos, Mantenimiento o reparaciones, Suministros, Otros.
2. Transporte: Pago del vehículo, Gastos de taxi o bus, Seguro, Licencias, Combustible, Mantenimiento, Otros.
3. Seguro: Casa, Salud, Vida, Auto, Otros.
4. Comida: Alimentos, Restaurantes o salidas, Otros.
5. Mascotas: Comida, Médicos, Limpieza, Juguetes, Otros.
6. Cuidado personal: Salud, Pelo y uñas, Ropa, Tintorería, Gimnasio, Tasas o cuotas de la organización, Otros.
7. Entretenimiento: Cine, Otros.
8. Préstamos: Personal, Estudiante, Tarjeta de crédito, Otros.
9. Impuestos: Nacionales, Municipales, Otros. (Adáptalo a El Salvador; en el Excel original eran Federales, Estatales, Locales.)
10. Ahorros o inversiones: Cuenta de jubilación, Cuenta de inversión, Universidad, Otros.
11. Regalos y donaciones: Organización benéfica 1, 2 y 3.
12. Legal: Abogados, Pensión alimenticia, Pagos por retención o fallo, Otros.

El usuario puede renombrar, agregar, eliminar y reordenar partidas y categorías. Esto es importante porque hoy personalizo nombres libremente (por ejemplo "Claude" dentro de Ahorros).

### 4.3 Fórmulas (deben coincidir exactamente con el Excel)
- Diferencia por partida = costo previsto − costo real. Positivo significa que gasté menos de lo previsto.
- Subtotal por categoría = suma de previsto, suma de real y suma de diferencias.
- Costo total previsto = suma del previsto de las 12 categorías.
- Costo real total = suma del real de las 12 categorías.
- Diferencia total = costo total previsto − costo real total.
- Saldo previsto = total de ingresos previstos − costo total previsto.
- Saldo real = total de ingresos reales − costo real total.
- Diferencia de saldo = saldo real − saldo previsto.
- "Ahorros o inversiones" cuenta como salida de dinero en los totales (igual que en el Excel), pero en los reportes muéstralo aparte como "dinero que pagué a mi yo futuro".
- Los campos vacíos cuentan como 0.
- Guarda el dinero como NUMERIC(12,2) en la base de datos. No uses float para cálculos monetarios (usa enteros en centavos o una librería decimal).
- Pon toda la lógica en un módulo puro (`lib/budget/calculations.ts`) con pruebas unitarias que repliquen estos casos del Excel:
  · Ingresos previstos 1059.65 + 80 = 1139.65.
  · Comida: Alimentos previsto 50 y real 63.57 da diferencia −13.57; Restaurantes previsto 80 y real 40 da diferencia +40.

### 4.4 Gestión de meses
- Lista de meses y selector de mes y año.
- Botón "Crear mes a partir del anterior": copia las categorías, partidas y montos previstos, y deja los reales en blanco. Así trabajo hoy: duplico la hoja del mes anterior (por ejemplo, la de diciembre).
- Los meses cerrados se pueden marcar como "cerrados" (solo lectura, con opción de reabrir).

## 5. Pantallas
1. Login / Registro / Recuperar contraseña.
2. Dashboard del mes:
   - Tarjetas con saldo previsto, saldo real y diferencia, en verde o rojo según el signo.
   - Gráfica de previsto contra real por categoría.
   - Distribución del gasto real (dona).
   - Las 3 categorías con mayor sobregasto.
3. Editor del presupuesto: ingresos arriba y las 12 categorías como tarjetas o tablas plegables, con edición inline, autoguardado (debounce) e indicador de "guardado".
   - Si real > previsto, la fila se resalta en rojo.
4. Historial: tendencia de ingresos, gastos y saldo de los últimos 12 meses.
5. Educación financiera:
   - Análisis 50/30/20 (necesidades, deseos, ahorro) con un mapeo de categorías que el usuario puede ajustar.
   - Tasa de ahorro del mes (ahorros reales / ingresos reales).
   - Calculadora de fondo de emergencia (meses de gastos cubiertos).
   - Calculadora simple de deuda: tiempo y costo de pagar un préstamo o tarjeta.
   - Consejos automáticos según los datos (por ejemplo: "Gastaste 27% más en Comida de lo previsto").
   - Glosario breve: presupuesto, saldo, interés compuesto, fondo de emergencia, etc.
6. Configuración: perfil, moneda (USD por defecto), administrar categorías y plantilla por defecto, exportar datos y eliminar cuenta.

## 6. Datos que no se pierdan
- Todo se guarda en PostgreSQL (Supabase); nada solo en localStorage.
- Exportar a Excel (.xlsx) y CSV con la misma estructura de la plantilla.
- Importar mi archivo .xlsx actual: leer cada hoja como un mes y mapear categorías y partidas por nombre (usa SheetJS).
- Usa borrado lógico (soft delete) en meses y partidas.
- Documenta cómo hacer respaldos (backups automáticos del proveedor + exportación manual).

## 7. Modelo de datos (propuesto; mejóralo si conviene)
- profiles(id, full_name, currency, created_at)
- budgets(id, user_id, year, month, status, notes, created_at, updated_at) UNIQUE(user_id, year, month)
- income_items(id, budget_id, user_id, kind ['planned'|'actual'], name, amount, sort_order)
- categories(id, user_id, name, sort_order, group_503020 ['need'|'want'|'saving'], is_default)
- budget_items(id, budget_id, category_id, user_id, name, planned_amount, actual_amount, sort_order, deleted_at)
Las migraciones SQL deben incluir índices, foreign keys, RLS y un seed que cree la plantilla por defecto cuando un usuario se registra (trigger en auth.users).

## 8. Requisitos no funcionales
- Interfaz en español, responsive (la usaré mucho desde el celular) y con modo oscuro.
- Accesible: etiquetas, contraste y navegación con teclado.
- Formato de moneda USD (es-SV): $1,139.65.
- Seguridad: variables de entorno en `.env.local` (nunca en el repo), validar con Zod en el servidor, la service role key nunca en el cliente y headers de seguridad.
- Código limpio y tipado, con ESLint + Prettier.

## 9. Forma de trabajo
Trabaja por fases y espera mi confirmación antes de pasar a la siguiente:
1. Estructura del proyecto, configuración de Supabase, migraciones SQL y RLS.
2. Autenticación completa.
3. Módulo de cálculos + pruebas.
4. Editor de presupuesto mensual + autoguardado + crear mes desde el anterior.
5. Dashboard e historial con gráficas.
6. Módulo de educación financiera.
7. Importar/exportar Excel.
8. Despliegue en Vercel + README con pasos de instalación, variables de entorno y cómo migrar a AWS en el futuro.

En cada fase entrégame: los archivos completos, los comandos a ejecutar y cómo probar que funciona. Si algo de mi descripción es ambiguo, pregúntame antes de asumir.