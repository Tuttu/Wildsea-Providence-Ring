// Wait for the OI library to be ready
OI.ready(function() {

    // Find all hexmap wrappers on the page
    const allMaps = document.querySelectorAll('.hexmap-wrapper');
    
    allMaps.forEach(wrapper => {
        // Get the config from the data attributes
        const config = {
            mapID: wrapper.dataset.mapId,
            hexjsonPath: wrapper.dataset.hexjsonPath,
            overflowImagesPath: wrapper.dataset.overflowImagesPath,
            labelImagesPath: wrapper.dataset.labelImagesPath,
            showLegend: wrapper.dataset.showLegend === 'true',
            mapElement: wrapper.querySelector('.hexmap-container'),
            legendElement: wrapper.querySelector('.legend-container')
        };
        
        // Launch this specific map
        if (config.mapElement && config.hexjsonPath) {
            initializeHexmap(config);
        } else {
            console.error('Hexmap init failed. Missing map element or hexjson path.', config);
        }
    });

});

/**
 * Initializes a single hexmap instance.
 * All logic from your original map.js is now inside here.
 */
async function initializeHexmap(config) {

    // --- 1. Fetch Image JSONs ---
    // We must fetch the image JSON files before initializing the map.
    // We use Promise.all to fetch them in parallel.
    let overflowImages = [];
    let labelImages = [];

    try {
        const [overflowResponse, labelResponse] = await Promise.all([
            fetch(config.overflowImagesPath),
            fetch(config.labelImagesPath)
        ]);
        overflowImages = await overflowResponse.json();
        labelImages = await labelResponse.json();
    } catch (e) {
        console.warn(`Could not load image JSONs for map ${config.mapID}.`, e);
    }
    
    // --- 2. Define Map Configuration ---
    // This is your config object from map.js, but using dynamic variables.
    const mapConfig = {
        'grid': {'show':true},
        'label': {
            'show': false,
            'clip': true,
            format: txt => `${txt}`
        },
        // Use the paths and data we loaded
        'hexjson': config.hexjsonPath, // oi.hexmap.js fetches this one itself
        'overflowImages': overflowImages,
        'labelImages': labelImages,

        // --- 3. Define Ready Function (Legend/Tooltip Logic) ---
        // This logic is now fully SCOPED to this map and its legend.
        'ready': function() {
            const hexmap = this; // 'this' is the map instance

            // --- Tooltip Logic (Scoped) ---
            // We attach the tooltip to the map's container div
            const mapContainer = hexmap.el;
            let tip = mapContainer.querySelector('.tooltip-hexmap');
            if (!tip) {
                tip = document.createElement('div');
                tip.classList.add('tooltip-hexmap');
                mapContainer.appendChild(tip);
            }
            
            hexmap.on('mouseover',function(e){
                // If the hex has the 'anchor' property,
                // stop right here and don't show a tooltip.
                if (e.data.data.anchor === true) {
                    return;
                }
                tip.style.display = 'block';
                tip.innerHTML = e.data.data.n+' ('+e.data.data.q+','+e.data.data.r+')<br />Region: '+(e.data.data.region || 'N/A');
                const bb = e.target.getBoundingClientRect();
                const bbo = mapContainer.getBoundingClientRect();
                tip.style.left = Math.round(bb.left + bb.width/2 - bbo.left + mapContainer.scrollLeft)+'px';
                tip.style.top = Math.round(bb.top + bb.height/2 - bbo.top)+'px';
            });

            hexmap.on('mouseout', function(e){
                tip.style.display = 'none';
            });

            // Boundaries are layered: regions first, then biomes, then rumors on top.
            // Highlighting moves a path to the front, so put the layers back in order afterwards.
            const layerRank = { region: 0, biome: 1 };   // any other type (e.g. rumor) is drawn last
            // Remember the order in which the paths were drawn so it can be restored exactly
            const drawOrder = new Map(Array.from(hexmap.el.querySelectorAll('.lines path')).map((path, i) => [path, i]));
            const restoreBoundaryOrder = () => {
                Array.from(hexmap.el.querySelectorAll('.lines path'))
                    .map(path => ({ path, i: drawOrder.get(path) ?? 0, rank: layerRank[path.getAttribute('data-type')] ?? 2 }))
                    .sort((a, b) => (a.rank - b.rank) || (a.i - b.i))
                    .forEach(o => o.path.parentNode.appendChild(o.path));
            };

            // --- Tooltip for the "?" of rumor zones: same bubble, showing the rumor's name ---
            // The rumor's dotted line and its "?" are highlighted while the mouse is over the "?".
            // Delegated on the map container so it keeps working when the boundaries are redrawn.
            const setRumorHighlight = (mark, on) => {
                const name = mark.getAttribute('data-name');
                Array.from(mapContainer.querySelectorAll('.lines path[data-type="rumor"]'))
                    .filter(path => path.getAttribute('data-name') === name)
                    .forEach(path => {
                        if (on) path.parentNode.appendChild(path); // Bring to front
                        path.classList.toggle('boundary-highlight', on);
                    });
                mark.classList.toggle('boundary-highlight', on);
                if (!on) restoreBoundaryOrder();
            };
            mapContainer.addEventListener('mouseover', function(e){
                const mark = e.target.closest ? e.target.closest('.rumor-mark') : null;
                if (!mark) return;
                tip.textContent = mark.getAttribute('data-name');
                tip.style.display = 'block';
                const bb = mark.getBoundingClientRect();
                const bbo = mapContainer.getBoundingClientRect();
                tip.style.left = Math.round(bb.left + bb.width/2 - bbo.left + mapContainer.scrollLeft)+'px';
                tip.style.top = Math.round(bb.bottom - bbo.top)+'px'; // just under the "?"
                setRumorHighlight(mark, true);
            });
            mapContainer.addEventListener('mouseout', function(e){
                const mark = e.target.closest ? e.target.closest('.rumor-mark') : null;
                if (!mark) return;
                tip.style.display = 'none';
                setRumorHighlight(mark, false);
            });

            // --- Legend Logic (Scoped) ---
            // Only run if the legend exists for this map
            if (config.showLegend && config.legendElement) {
                const legendEl = config.legendElement;

                // --- Collapsible Sections ---
                const headers = legendEl.querySelectorAll('.collapsible-header');
                headers.forEach(header => {
                    header.addEventListener('click', () => {
                        header.classList.toggle('active');
                    });
                });

                // --- Legend Filter ---
                const filterInput = legendEl.querySelector('.legend-filter'); // Use class
                filterInput.addEventListener('input', (e) => {
                    const searchTerm = e.target.value.toLowerCase();
                    const sections = legendEl.querySelectorAll('.legend-section');

                    sections.forEach(section => {
                        const items = section.querySelectorAll('.hexmap-legend li');
                        let visibleItems = 0;
                        items.forEach(item => {
                            const itemText = item.textContent.toLowerCase();
                            if (itemText.includes(searchTerm)) {
                                item.classList.remove('hidden');
                                visibleItems++;
                            } else {
                                item.classList.add('hidden');
                            }
                        });

                        const header = section.querySelector('.collapsible-header');

                        // Rule 1: Hide or show the header itself
                        if (visibleItems === 0 && searchTerm) {
                            header.classList.add('hidden');
                        } else {
                            header.classList.remove('hidden');
                        }

                        // Rule 2: Expand or collapse the section
                        if (visibleItems > 0 && searchTerm) {
                            // If there are matches AND the user is searching, expand it
                            header.classList.add('active');
                        } else {
                            // If there are no matches OR the filter is empty, collapse it
                            header.classList.remove('active');
                        }
                    });

                    // Biomes and rumors only have a name: show/hide them according to the search term
                    [['.legend-biome', '.legend-biome-group'], ['.legend-rumor', '.legend-rumor-group']].forEach(([itemSel, groupSel]) => {
                        let visibleNames = 0;
                        legendEl.querySelectorAll(itemSel).forEach(entry => {
                            if (entry.textContent.toLowerCase().includes(searchTerm)) {
                                entry.classList.remove('hidden');
                                visibleNames++;
                            } else {
                                entry.classList.add('hidden');
                            }
                        });
                        const group = legendEl.querySelector(groupSel);
                        if (group) group.classList.toggle('hidden', !!searchTerm && visibleNames === 0);
                    });
                });

                // --- Legend Hover (POI) ---
                const poiLegendItems = legendEl.querySelectorAll('.poi-legend li'); // Use class
                poiLegendItems.forEach(item => {
                    const hexId = item.getAttribute('data-hex-id');
                    if (hexId && hexmap.areas[hexId]) {
                        item.addEventListener('mouseover', () => hexmap.regionFocus(hexId));
                        item.addEventListener('mouseout', () => hexmap.regionBlur(hexId));
                    }
                });

                // --- Legend Hover (Region) ---
                // Find all collapsible headers that have a region ID
                const regionLegendHeaders = legendEl.querySelectorAll('.collapsible-header[data-region-id]'); 
                regionLegendHeaders.forEach(item => {
                    const regionId = item.getAttribute('data-region-id');
                    
                    // Get the map's root element to search within it
                    const mapContainer = hexmap.el; 
                    
                    // Find ALL path segments that START WITH this region's name
                    const boundaryPaths = mapContainer.querySelectorAll(`.lines path[data-type="region"][data-name^="${regionId}"]`);

                    if (regionId && boundaryPaths.length > 0) {
                        // Add mouseover event to the legend header
                        item.addEventListener('mouseover', () => {
                            // Loop through all found paths and highlight them
                            document.querySelectorAll(".map-label").forEach( x => x.classList.add("image-hidden"))
                            boundaryPaths.forEach(path => {
                                if (path.parentNode) {
                                    path.parentNode.appendChild(path); // Bring to front
                                }
                                path.classList.add('boundary-highlight');
                            });
                        });
                        
                        // Add mouseout event to the legend header
                        item.addEventListener('mouseout', () => {
                            document.querySelectorAll(".map-label").forEach( x => x.classList.remove("image-hidden"))
                            // Loop through all found paths and remove the highlight
                            boundaryPaths.forEach(path => {
                                path.classList.remove('boundary-highlight');
                            });
                            restoreBoundaryOrder();
                        });
                    }
                });

                // --- Legend Hover (name-only layers: Biomes and Rumors) ---
                const setupLayerHover = (itemSelector, idAttr, type) => {
                    legendEl.querySelectorAll(itemSelector).forEach(item => {
                        const layerId = item.getAttribute(idAttr);

                        // Paths are looked up on hover so they are always the current ones.
                        // A boundary "Forest" also matches variants such as "Forest_Dashed".
                        const getPaths = () => Array.from(hexmap.el.querySelectorAll(`.lines path[data-type="${type}"]`)).filter(path => {
                            const name = path.getAttribute('data-name') || '';
                            return name === layerId || name.indexOf(layerId + '_') === 0;
                        });

                        // The "?" drawn in the middle of a rumor zone is highlighted with it
                        const getMarks = () => Array.from(hexmap.el.querySelectorAll('.rumor-mark')).filter(mark => mark.getAttribute('data-name') === layerId);

                        item.addEventListener('mouseover', () => {
                            document.querySelectorAll(".map-label").forEach(x => x.classList.add("image-hidden"));
                            getPaths().forEach(path => {
                                path.parentNode.appendChild(path); // Bring to front
                                path.classList.add('boundary-highlight');
                            });
                            getMarks().forEach(mark => mark.classList.add('boundary-highlight'));
                        });

                        item.addEventListener('mouseout', () => {
                            document.querySelectorAll(".map-label").forEach(x => x.classList.remove("image-hidden"));
                            getPaths().forEach(path => path.classList.remove('boundary-highlight'));
                            getMarks().forEach(mark => mark.classList.remove('boundary-highlight'));
                            restoreBoundaryOrder();
                        });
                    });
                };
                setupLayerHover('.legend-biome[data-biome-id]', 'data-biome-id', 'biome');
                setupLayerHover('.legend-rumor[data-rumor-id]', 'data-rumor-id', 'rumor');
            }
        } // end ready function
    }; // end mapConfig

    // --- 4. Create the Map! ---
    // Finally, initialize the map on its specific container element.
    new OI.hexmap(config.mapElement, mapConfig);
}