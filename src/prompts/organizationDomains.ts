import type { Organization } from '../domain/organizations/schema';

export const organizationDomains = {
  gang: 'org_gang',
  government: 'org_government',
  civil: 'org_civil',
  business: 'org_business',
} as const satisfies { readonly [Kind in Organization['kind']]: `org_${Kind}` };
