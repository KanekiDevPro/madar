const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const resource = value => object(value) && (typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0 || typeof value.id === 'string' && /^[0-9]+$/.test(value.id));
export function validMutationResponse(type, endpoint, method, data, status, empty = false) {
  if (status < 200 || status >= 300 || object(data) && ('errors' in data || 'error' in data || data.ok === false)) return false;
  if (type === 'do') {
    if (method === 'DELETE') return status === 204 && empty;
    if (endpoint === '/droplets') return object(data) && (resource(data.droplet) || Array.isArray(data.droplets) && data.droplets.length > 0 && data.droplets.every(resource));
    if (/^\/droplets\/\d+\/actions$/.test(endpoint)) return object(data) && resource(data.action) && ['in-progress','completed'].includes(data.action.status);
    // No PUT branch: the public v2 reference documents only GET and DELETE on
    // /v2/droplets/{id}, so a 2xx PUT must never be accepted as a rename.
    return false;
  }
  if (type === 'linode') {
    if (endpoint === '/linode/instances' || /\/backups$/.test(endpoint) || /\/rebuild$/.test(endpoint) || method === 'PUT' && /^\/linode\/instances\/\d+$/.test(endpoint)) return resource(data);
    if (method === 'DELETE') return object(data) && Object.keys(data).length === 0;
    if (method === 'POST' && /^\/linode\/instances\/\d+\/backups\/\d+\/restore$/.test(endpoint)) return object(data) && Object.keys(data).length === 0;
    if (/^\/linode\/instances\/\d+\/(boot|reboot|shutdown|resize|password|backups\/enable|backups\/cancel)$/.test(endpoint)) return object(data) && Object.keys(data).length === 0;
  }
  return false;
}
