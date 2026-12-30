import * as fs from 'fs';
import * as path from 'path';

/**
 * Prueba de aptitud arquitectónica (Architecture Fitness Test).
 * Garantiza automáticamente las reglas de AGENTS.md y business-and-architecture-rules.md:
 * 1. Ningún módulo importa repositorios internos de otro módulo.
 * 2. Se respeta el grafo acíclico de dependencias permitidas entre los 8 módulos.
 */
describe('Límites de arquitectura del Monolito Modular', () => {
  const modulesRoot = path.resolve(__dirname, '../src/modules');

  const allowedDependencies: Record<string, string[]> = {
    auditoria: [],
    'auth-usuarios': ['auditoria'],
    pacientes: ['auditoria'],
    agenda: ['pacientes', 'auth-usuarios', 'auditoria'],
    'historia-clinica': ['pacientes', 'agenda', 'auditoria'],
    caja: ['pacientes', 'auditoria'],
    odontologia: ['pacientes', 'agenda', 'caja', 'auditoria'],
    consultas: ['pacientes', 'agenda', 'auditoria'],
  };

  function listTsFiles(dir: string): string[] {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...listTsFiles(fullPath));
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        files.push(fullPath);
      }
    }
    return files;
  }

  function extractImports(source: string): string[] {
    const regex = /from\s+['"]([^'"]+)['"]/g;
    const imports: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(source)) !== null) {
      imports.push(match[1]);
    }
    return imports;
  }

  it('existen exactamente los 8 módulos definidos en la arquitectura', () => {
    const actualModules = fs
      .readdirSync(modulesRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    expect(actualModules).toEqual(Object.keys(allowedDependencies).sort());
  });

  it('ningún módulo viola el grafo de dependencias ni importa repositorios ajenos', () => {
    const violations: string[] = [];

    for (const moduleName of Object.keys(allowedDependencies)) {
      const moduleDir = path.join(modulesRoot, moduleName);
      const files = listTsFiles(moduleDir);

      for (const filePath of files) {
        const content = fs.readFileSync(filePath, 'utf8');
        const imports = extractImports(content);

        for (const imp of imports) {
          if (!imp.startsWith('.')) continue;

          const resolved = path.resolve(path.dirname(filePath), imp);
          if (!resolved.startsWith(modulesRoot + path.sep)) continue;

          const relativeToModules = path.relative(modulesRoot, resolved);
          const targetModule = relativeToModules.split(path.sep)[0];

          if (targetModule === moduleName) continue;

          if (!allowedDependencies[moduleName].includes(targetModule)) {
            violations.push(
              `Dependencia prohibida: "${moduleName}" (${path.basename(filePath)}) importa "${targetModule}" (${imp})`,
            );
          }

          if (imp.includes('repository')) {
            violations.push(
              `Aislamiento roto: "${moduleName}" (${path.basename(filePath)}) importa repositorio de "${targetModule}" (${imp})`,
            );
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
