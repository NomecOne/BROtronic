
import { RomAnalysis } from '../types';

export class ROMLoaderService {
  /**
   * Fetches a binary from a web URL.
   * Resolves the path relative to the application's base directory.
   */
  static async fetchFromUrl(url: string): Promise<ArrayBuffer> {
    try {
      // document.baseURI respects the <base> tag in index.html.
      // We ensure it ends with a slash if it doesn't look like a file,
      // which is critical for GitHub Pages subpath resolution.
      let base = document.baseURI;
      const urlObj = new URL(base);
      if (!urlObj.pathname.endsWith('/') && !urlObj.pathname.split('/').pop()?.includes('.')) {
        urlObj.pathname += '/';
        base = urlObj.toString();
      }
      
      const resolvedUrl = new URL(url, base).href;
      const response = await fetch(resolvedUrl);
      
      if (!response.ok) {
        throw new Error(`Server Error (${response.status}): The ROM could not be found at ${resolvedUrl}.`);
      }

      // Check content type to ensure we didn't get an HTML 404 page redirect
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        throw new Error(`Integrity Error: The server returned a web page instead of a binary file. Check the path: ${resolvedUrl}`);
      }

      const buffer = await response.arrayBuffer();

      // Basic signature check to ensure it's not a short text error disguised as a binary
      if (buffer.byteLength < 100) {
         throw new Error('Data Transfer Error: The fetched file is too small to be a valid ROM.');
      }

      const checkSlice = new Uint8Array(buffer.slice(0, 50));
      const decoder = new TextDecoder();
      const textCheck = decoder.decode(checkSlice).toLowerCase();
      
      if (textCheck.includes('<!doc') || textCheck.includes('<html') || textCheck.includes('<script')) {
        throw new Error(`Data Corruption: The fetched file contains HTML tags. Verify the repository path.`);
      }
      
      return buffer;
    } catch (err: any) {
      // Re-wrap to ensure the error message is clean for the UI
      if (err.message === 'Failed to fetch') {
        throw new Error('Network Error: Could not connect to the repository. Ensure you are online and the path is correct.');
      }
      throw err;
    }
  }

  /**
   * File size check, plus what src/rom made of the image when an analysis is given.
   * 32K files are 412/075 chips at CPU 0x8000; 128K files have a blank upper half.
   */
  static getFileValidation(size: number, analysis?: RomAnalysis): { valid: boolean; message: string } {
    const sizes = [32768, 65536, 131072];
    if (analysis && analysis.layout.name === 'unknown') {
      return { valid: false, message: `${size / 1024}KB file, but no Motronic map pointer block found` };
    }
    if (sizes.includes(size)) {
      const layout = analysis ? `, layout ${analysis.layout.name}` : '';
      return { valid: true, message: `Standard ${size / 1024}KB Binary${layout}` };
    }
    return { valid: false, message: `Non-standard size (${(size / 1024).toFixed(1)}KB)` };
  }
}
