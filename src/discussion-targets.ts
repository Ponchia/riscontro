import type { Config, Resource } from './config.js';
import { dateInZone } from './time.js';

export function publicTarget(resource: Resource) {
  switch (resource.provider) {
    case 'github':
      return 'github.com/' + resource.repository.toLowerCase();
    case 'npm':
      return 'www.npmjs.com/package/' + resource.package;
    case 'pypi':
      return 'pypi.org/project/' + resource.package;
    case 'plausible':
      return resource.siteId;
  }
}

// Only suggest enabled resources currently mapped to the project. As in
// prepareSearch, even a historical scope rules out matching a whole site.
export function discussionTargets(config: Config, now: Date) {
  const today = dateInZone(now);
  const enabled = new Map(config.resources.filter((r) => r.enabled).map((r) => [r.id, r]));
  const links = new Map<string, string>();
  const projects = config.projects
    .map(({ id, label, resources }) => {
      const scoped = new Set(resources.filter((b) => b.scope).map((b) => b.resource));
      const active = new Set<string>();
      for (const b of resources) {
        const resource = enabled.get(b.resource);
        if (
          !resource ||
          (b.effectiveFrom && b.effectiveFrom > today) ||
          (b.effectiveTo && b.effectiveTo < today)
        )
          continue;
        active.add(resource.id);
        if (!scoped.has(resource.id)) {
          const link = publicTarget(resource);
          if (link) links.set(resource.id, link);
        }
      }
      return {
        id,
        label,
        resources: [...active].map((resource) => ({
          id: resource,
          linkAllowed: !scoped.has(resource) && links.has(resource),
        })),
      };
    })
    .filter((p) => p.resources.length);
  return { demo: config.demo, name: config.name, projects, links: Object.fromEntries(links) };
}
