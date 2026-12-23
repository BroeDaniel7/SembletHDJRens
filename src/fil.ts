/** En fil fra en mail på vej til Minuba eller til en ny mail. */
export interface Fil {
  navn: string;
  contentType: string;
  indhold: Uint8Array;
}
