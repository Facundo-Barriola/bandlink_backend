import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL no está definida');

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

// ─── Helpers ─────────────────────────────────────────────────────────────────

function normalize(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '_');
}

// ─── Datos ───────────────────────────────────────────────────────────────────

const GENRES: { name: string }[] = [
  // Rock
  { name: 'Rock' },
  { name: 'Rock Nacional' },
  { name: 'Rock Clásico' },
  { name: 'Rock Alternativo' },
  { name: 'Hard Rock' },
  { name: 'Indie Rock' },
  { name: 'Indie' },
  { name: 'Grunge' },
  { name: 'Post-Rock' },
  { name: 'Shoegaze' },
  { name: 'Punk' },
  { name: 'Post-Punk' },
  // Metal
  { name: 'Metal' },
  { name: 'Heavy Metal' },
  { name: 'Thrash Metal' },
  { name: 'Nu Metal' },
  // Pop
  { name: 'Pop' },
  { name: 'Pop Latino' },
  { name: 'Synthpop' },
  // Hip Hop / Urbano
  { name: 'Hip Hop' },
  { name: 'Rap' },
  { name: 'Trap' },
  { name: 'R&B' },
  { name: 'Soul' },
  { name: 'Funk' },
  // Jazz / Blues
  { name: 'Jazz' },
  { name: 'Blues' },
  { name: 'Bossa Nova' },
  // Electrónica
  { name: 'Electrónica' },
  { name: 'House' },
  { name: 'Techno' },
  { name: 'Trance' },
  { name: 'Drum and Bass' },
  { name: 'Ambient' },
  { name: 'Dubstep' },
  // Latino / Folclore
  { name: 'Cumbia' },
  { name: 'Cumbia Villera' },
  { name: 'Cuarteto' },
  { name: 'Folklore' },
  { name: 'Tango' },
  { name: 'Murga' },
  { name: 'Salsa' },
  { name: 'Bachata' },
  { name: 'Reggaeton' },
  { name: 'Samba' },
  { name: 'Flamenco' },
  // Otros
  { name: 'Reggae' },
  { name: 'Ska' },
  { name: 'Gospel' },
  { name: 'Country' },
  { name: 'Música Clásica' },
];

type InstrumentSeed = { name: string; category: string };

const INSTRUMENTS: InstrumentSeed[] = [
  // Cuerdas pulsadas
  { name: 'Guitarra Eléctrica',  category: 'Cuerdas pulsadas' },
  { name: 'Guitarra Acústica',   category: 'Cuerdas pulsadas' },
  { name: 'Guitarra Clásica',    category: 'Cuerdas pulsadas' },
  { name: 'Bajo Eléctrico',      category: 'Cuerdas pulsadas' },
  { name: 'Bajo Acústico',       category: 'Cuerdas pulsadas' },
  { name: 'Ukelele',             category: 'Cuerdas pulsadas' },
  { name: 'Arpa',                category: 'Cuerdas pulsadas' },
  { name: 'Charango',            category: 'Cuerdas pulsadas' },
  { name: 'Banjo',               category: 'Cuerdas pulsadas' },
  { name: 'Bandola',             category: 'Cuerdas pulsadas' },
  { name: 'Cuatro Venezolano',   category: 'Cuerdas pulsadas' },
  // Cuerdas frotadas
  { name: 'Violín',              category: 'Cuerdas frotadas' },
  { name: 'Viola',               category: 'Cuerdas frotadas' },
  { name: 'Cello',               category: 'Cuerdas frotadas' },
  { name: 'Contrabajo',          category: 'Cuerdas frotadas' },
  // Viento madera
  { name: 'Flauta Traversa',     category: 'Viento madera' },
  { name: 'Quena',               category: 'Viento madera' },
  { name: 'Siku',                category: 'Viento madera' },
  { name: 'Clarinete',           category: 'Viento madera' },
  { name: 'Saxofón Alto',        category: 'Viento madera' },
  { name: 'Saxofón Tenor',       category: 'Viento madera' },
  { name: 'Saxofón Barítono',    category: 'Viento madera' },
  { name: 'Oboe',                category: 'Viento madera' },
  { name: 'Fagot',               category: 'Viento madera' },
  // Viento metal
  { name: 'Trompeta',            category: 'Viento metal' },
  { name: 'Trombón',             category: 'Viento metal' },
  { name: 'Tuba',                category: 'Viento metal' },
  { name: 'Corno Francés',       category: 'Viento metal' },
  // Teclados
  { name: 'Piano',               category: 'Teclados' },
  { name: 'Piano Eléctrico',     category: 'Teclados' },
  { name: 'Teclado',             category: 'Teclados' },
  { name: 'Sintetizador',        category: 'Teclados' },
  { name: 'Órgano',              category: 'Teclados' },
  { name: 'Acordeón',            category: 'Teclados' },
  { name: 'Bandoneón',           category: 'Teclados' },
  { name: 'Melódica',            category: 'Teclados' },
  // Percusión
  { name: 'Batería',             category: 'Percusión' },
  { name: 'Batería Electrónica', category: 'Percusión' },
  { name: 'Cajón Peruano',       category: 'Percusión' },
  { name: 'Congas',              category: 'Percusión' },
  { name: 'Bongos',              category: 'Percusión' },
  { name: 'Bombo Leguero',       category: 'Percusión' },
  { name: 'Marimba',             category: 'Percusión' },
  { name: 'Xilófono',            category: 'Percusión' },
  { name: 'Pandereta',           category: 'Percusión' },
  { name: 'Djembé',              category: 'Percusión' },
  { name: 'Timbal',              category: 'Percusión' },
  // Voz
  { name: 'Voz',                 category: 'Voz' },
  // Digital
  { name: 'DJ / Controlador',    category: 'Digital / DJ' },
  { name: 'Producción Musical',  category: 'Digital / DJ' },
];

type EquipmentSeed = { name: string; category: string };

const EQUIPMENT: EquipmentSeed[] = [
  // Amplificación
  { name: 'Amplificador de Guitarra',          category: 'Amplificación' },
  { name: 'Amplificador Valvular',             category: 'Amplificación' },
  { name: 'Amplificador de Bajo',              category: 'Amplificación' },
  { name: 'Combo de Guitarra',                 category: 'Amplificación' },
  { name: 'Cabinet 4x12',                      category: 'Amplificación' },
  { name: 'Cabinet 2x12',                      category: 'Amplificación' },
  { name: 'Amplificador de Teclado',           category: 'Amplificación' },
  // Batería y percusión
  { name: 'Batería Acústica Completa',         category: 'Batería y percusión' },
  { name: 'Batería Electrónica',               category: 'Batería y percusión' },
  { name: 'Platillos (Hi-hat, Crash, Ride)',   category: 'Batería y percusión' },
  { name: 'Bombo Adicional',                   category: 'Batería y percusión' },
  { name: 'Pad de Práctica',                   category: 'Batería y percusión' },
  { name: 'Cajón Peruano',                     category: 'Batería y percusión' },
  { name: 'Congas',                            category: 'Batería y percusión' },
  { name: 'Bongos',                            category: 'Batería y percusión' },
  { name: 'Djembé',                            category: 'Batería y percusión' },
  { name: 'Bombo Leguero',                     category: 'Batería y percusión' },
  { name: 'Timbal',                            category: 'Batería y percusión' },
  // Teclados y sintetizadores
  { name: 'Piano Digital',                     category: 'Teclados y sintetizadores' },
  { name: 'Sintetizador',                      category: 'Teclados y sintetizadores' },
  { name: 'Teclado MIDI',                      category: 'Teclados y sintetizadores' },
  { name: 'Órgano Hammond',                    category: 'Teclados y sintetizadores' },
  { name: 'Piano Eléctrico (Rhodes/Wurlitzer)',category: 'Teclados y sintetizadores' },
  // PA y monitoreo
  { name: 'Sistema PA',                        category: 'PA y monitoreo' },
  { name: 'Monitor de Escenario',              category: 'PA y monitoreo' },
  { name: 'Subwoofer',                         category: 'PA y monitoreo' },
  { name: 'Monitor In-Ear (IEM)',              category: 'PA y monitoreo' },
  { name: 'Auriculares de Monitoreo',          category: 'PA y monitoreo' },
  { name: 'Monitores de Estudio',              category: 'PA y monitoreo' },
  // Micrófonos
  { name: 'Micrófono Dinámico',               category: 'Micrófonos' },
  { name: 'Micrófono de Condensador',         category: 'Micrófonos' },
  { name: 'Micrófono de Bombo',               category: 'Micrófonos' },
  { name: 'Micrófono de Overhead',            category: 'Micrófonos' },
  { name: 'Micrófono de Caja',                category: 'Micrófonos' },
  { name: 'Set de Micrófonos para Batería',   category: 'Micrófonos' },
  { name: 'Micrófono de Cuello de Ganso',     category: 'Micrófonos' },
  // Mezcladores y procesadores
  { name: 'Consola de Mezcla Analógica',      category: 'Mezcladores y procesadores' },
  { name: 'Consola de Mezcla Digital',        category: 'Mezcladores y procesadores' },
  { name: 'Interface de Audio',               category: 'Mezcladores y procesadores' },
  { name: 'Compresor Externo',                category: 'Mezcladores y procesadores' },
  { name: 'Ecualizador Gráfico',              category: 'Mezcladores y procesadores' },
  { name: 'Procesador de Efectos',            category: 'Mezcladores y procesadores' },
  // Grabación
  { name: 'Computadora con DAW',              category: 'Grabación' },
  { name: 'Grabador Multipista',              category: 'Grabación' },
  { name: 'Patchbay',                         category: 'Grabación' },
  { name: 'Preamp Externo',                   category: 'Grabación' },
  { name: 'Caja DI',                          category: 'Grabación' },
  // Cables y accesorios
  { name: 'Cables XLR',                       category: 'Cables y accesorios' },
  { name: 'Cables de Instrumento',            category: 'Cables y accesorios' },
  { name: 'Pie de Micrófono (recto)',         category: 'Cables y accesorios' },
  { name: 'Pie de Micrófono (boom)',          category: 'Cables y accesorios' },
  { name: 'Atril para Partitura',             category: 'Cables y accesorios' },
  { name: 'Banco de Baterista',               category: 'Cables y accesorios' },
  { name: 'Sillas',                           category: 'Cables y accesorios' },
  { name: 'Splitter de Señal',                category: 'Cables y accesorios' },
  // Acústica e infraestructura
  { name: 'Paneles Acústicos',                category: 'Acústica e infraestructura' },
  { name: 'Trampas de Bajos',                 category: 'Acústica e infraestructura' },
  { name: 'Cabina de Voz (vocal booth)',      category: 'Acústica e infraestructura' },
  { name: 'Aire Acondicionado',               category: 'Acústica e infraestructura' },
  { name: 'Iluminación de Escenario',         category: 'Acústica e infraestructura' },
  // DJ y producción
  { name: 'Controlador DJ',                   category: 'DJ y producción' },
  { name: 'Tornamesas (CDJ)',                 category: 'DJ y producción' },
  { name: 'Mixer DJ',                         category: 'DJ y producción' },
  { name: 'Laptop para Producción',           category: 'DJ y producción' },
  { name: 'Sampler / Pad Controller',         category: 'DJ y producción' },
];

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log('🌱 Iniciando seed...\n');

  // Géneros
  const genresResult = await prisma.genres.createMany({
    data: GENRES.map((g) => ({
      name: g.name,
      normalized_name: normalize(g.name),
      source: 'manual',
      external_id: randomUUID(),
    })),
    skipDuplicates: true,
  });
  console.log(`✅ Géneros insertados: ${genresResult.count} / ${GENRES.length}`);

  // Instrumentos
  const instrumentsResult = await prisma.instrument.createMany({
    data: INSTRUMENTS.map((i) => ({
      name: i.name,
      normalized_name: normalize(i.name),
      category: i.category,
      source: 'manual',
      external_id: randomUUID(),
    })),
    skipDuplicates: true,
  });
  console.log(`✅ Instrumentos insertados: ${instrumentsResult.count} / ${INSTRUMENTS.length}`);

  // Equipamiento
  const equipmentResult = await prisma.equipment.createMany({
    data: EQUIPMENT.map((e) => ({
      name: e.name,
      category: e.category,
    })),
    skipDuplicates: true,
  });
  console.log(`✅ Equipamiento insertado: ${equipmentResult.count} / ${EQUIPMENT.length}`);

  console.log('\n🎸 Seed completado.');
}

main()
  .catch((e) => {
    console.error('❌ Error en seed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
