/**
 * 2D Map with Deck.gl + Mapbox
 * Points: ScatterplotLayer, HeatmapLayer, HexagonLayer
 * Polygons: GeoJsonLayer
 * Lines: PathLayer
 */
class Map2D {
    constructor(containerId = 'map2d') {
        this.containerId = containerId;
        this.map = null;
        this.overlay = null;
        this.currentData = [];
        this.currentGeojson = null;
        this.currentLayerType = 'point';
        this.currentRenderMode = 'scatter'; // scatter, heatmap, hexagon
        this.originalBounds = null;
    }

    async initialize(token) {
        if (!token) {
            console.error('No Mapbox token provided');
            return;
        }

        mapboxgl.accessToken = token;

        this.map = new mapboxgl.Map({
            container: this.containerId,
            style: 'mapbox://styles/mapbox/dark-v11',
            center: [44, 24],
            zoom: 5,
            pitch: 0,
            bearing: 0,
            antialias: true
        });

        this.map.addControl(new mapboxgl.NavigationControl());

        await new Promise(resolve => this.map.on('load', resolve));

        this.overlay = new deck.MapboxOverlay({ layers: [] });
        this.map.addControl(this.overlay);

        this.setupControls();
        console.log('2D Map initialized');
    }

    setupControls() {
        // Controls are now handled by app.js via the Layers panel
        // This method is kept for compatibility but controls are set up elsewhere
        console.log('Map2D controls ready');
    }

    updateControlsVisibility() {
        // Handled by app.js
    }

    updateVisualization(visualization) {
        if (!visualization || !visualization.geojson) return;
        if (!this.overlay) {
            console.warn('2D Map not ready');
            return;
        }

        this.currentGeojson = visualization.geojson;
        this.currentLayerType = visualization.layer_type || 'point';
        this.originalBounds = visualization.bounds;
        this.isAnalysisMode = false;

        // Convert features to data array for point layers
        if (this.currentLayerType === 'point') {
            this.currentData = visualization.geojson.features.map(f => ({
                position: f.geometry.coordinates,
                longitude: f.geometry.coordinates[0],
                latitude: f.geometry.coordinates[1],
                properties: f.properties
            }));
        }

        // Update UI - feature count is now in map-info
        const countEl = document.getElementById('feature-count');
        if (countEl) {
            const count = visualization.geojson.features.length;
            countEl.textContent = `${count} ${this.currentLayerType}${count !== 1 ? 's' : ''}`;
        }

        // Remove any existing Mapbox cluster source/layers
        this.removeClusterLayers();

        this.renderLayers();

        if (visualization.bounds) {
            this.fitBounds(visualization.bounds);
        }
    }

    // Special update for analysis results with clustering support
    updateAnalysisVisualization(visualization) {
        if (!visualization || !visualization.geojson) return;
        if (!this.map) {
            console.warn('Map not ready');
            return;
        }

        this.currentGeojson = visualization.geojson;
        this.currentLayerType = 'point';
        this.isAnalysisMode = true;

        // Update feature count
        const countEl = document.getElementById('feature-count');
        if (countEl) {
            const count = visualization.geojson.features.length;
            countEl.textContent = `${count} point${count !== 1 ? 's' : ''}`;
        }

        // Clear deck.gl layers
        if (this.overlay) {
            this.overlay.setProps({ layers: [] });
        }

        // Use Mapbox native clustering for analysis results
        this.renderClusteredAnalysisLayer(visualization.geojson);

        // Fit bounds to data
        this.fitToFeatures(visualization.geojson.features);
    }

    renderClusteredAnalysisLayer(geojson) {
        // Remove existing cluster layers first
        this.removeClusterLayers();

        // Group features by their analysis cluster (so red only clusters with red, white with white, etc.)
        const featuresByCluster = {};
        geojson.features.forEach(f => {
            const clusterId = f.properties.cluster_id === null ? 'unclustered' : String(f.properties.cluster_id);
            if (!featuresByCluster[clusterId]) {
                featuresByCluster[clusterId] = {
                    color: f.properties.color,
                    features: []
                };
            }
            featuresByCluster[clusterId].features.push(f);
        });

        // Create a separate source and layer for each analysis cluster
        Object.entries(featuresByCluster).forEach(([clusterId, data], idx) => {
            const sourceId = `analysis-cluster-${clusterId}`;
            const clusterLayerId = `cluster-circles-${clusterId}`;
            const countLayerId = `cluster-count-${clusterId}`;
            const pointLayerId = `cluster-points-${clusterId}`;

            // Add source with clustering - each analysis cluster clusters separately
            this.map.addSource(sourceId, {
                type: 'geojson',
                data: {
                    type: 'FeatureCollection',
                    features: data.features
                },
                cluster: true,
                clusterMaxZoom: 14,
                clusterRadius: 40,
                clusterMinPoints: 2
            });

            // Clustered circles - use the analysis cluster's color
            this.map.addLayer({
                id: clusterLayerId,
                type: 'circle',
                source: sourceId,
                filter: ['has', 'point_count'],
                paint: {
                    'circle-color': data.color,
                    'circle-radius': [
                        'step',
                        ['get', 'point_count'],
                        14,    // 2-9 points
                        10, 18, // 10-29 points
                        30, 22  // 30+ points
                    ],
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#000',
                    'circle-opacity': 0.9
                }
            });

            // Cluster count labels
            this.map.addLayer({
                id: countLayerId,
                type: 'symbol',
                source: sourceId,
                filter: ['has', 'point_count'],
                layout: {
                    'text-field': '{point_count_abbreviated}',
                    'text-font': ['DIN Offc Pro Medium', 'Arial Unicode MS Bold'],
                    'text-size': 11
                },
                paint: {
                    'text-color': data.color === '#ffffff' ? '#000' : '#fff'
                }
            });

            // Individual points - use their assigned color
            this.map.addLayer({
                id: pointLayerId,
                type: 'circle',
                source: sourceId,
                filter: ['!', ['has', 'point_count']],
                paint: {
                    'circle-color': data.color,
                    'circle-radius': 7,
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#000'
                }
            });

            // Click on cluster to zoom in
            this.map.on('click', clusterLayerId, (e) => {
                const features = this.map.queryRenderedFeatures(e.point, { layers: [clusterLayerId] });
                if (!features.length) return;
                const mapboxClusterId = features[0].properties.cluster_id;
                this.map.getSource(sourceId).getClusterExpansionZoom(mapboxClusterId, (err, zoom) => {
                    if (err) return;
                    this.map.easeTo({
                        center: features[0].geometry.coordinates,
                        zoom: zoom
                    });
                });
            });

            // Click on individual point
            this.map.on('click', pointLayerId, (e) => {
                const coords = e.features[0].geometry.coordinates.slice();
                const props = e.features[0].properties;
                
                new mapboxgl.Popup()
                    .setLngLat(coords)
                    .setHTML(`
                        <div class="popup-content">
                            <strong>${props.name || 'Point'}</strong><br>
                            ${props.cluster_name || ''}<br>
                            ${props.commodity || ''}<br>
                            ${props.region || ''}
                        </div>
                    `)
                    .addTo(this.map);
            });

            // Cursor changes
            this.map.on('mouseenter', clusterLayerId, () => {
                this.map.getCanvas().style.cursor = 'pointer';
            });
            this.map.on('mouseleave', clusterLayerId, () => {
                this.map.getCanvas().style.cursor = '';
            });
            this.map.on('mouseenter', pointLayerId, () => {
                this.map.getCanvas().style.cursor = 'pointer';
            });
            this.map.on('mouseleave', pointLayerId, () => {
                this.map.getCanvas().style.cursor = '';
            });
        });
    }

    removeClusterLayers() {
        // Remove old single-source layers (backwards compatibility)
        const oldLayers = ['analysis-clusters', 'analysis-clusters-count', 'analysis-unclustered'];
        const oldSources = ['analysis-points'];

        oldLayers.forEach(id => {
            if (this.map.getLayer(id)) {
                this.map.removeLayer(id);
            }
        });

        oldSources.forEach(id => {
            if (this.map.getSource(id)) {
                this.map.removeSource(id);
            }
        });

        // Remove all cluster-specific layers and sources
        const style = this.map.getStyle();
        if (style && style.layers) {
            const layersToRemove = style.layers
                .filter(l => l.id.startsWith('cluster-'))
                .map(l => l.id);
            
            layersToRemove.forEach(id => {
                if (this.map.getLayer(id)) {
                    this.map.removeLayer(id);
                }
            });
        }

        if (style && style.sources) {
            const sourcesToRemove = Object.keys(style.sources)
                .filter(s => s.startsWith('analysis-cluster-'));
            
            sourcesToRemove.forEach(id => {
                if (this.map.getSource(id)) {
                    this.map.removeSource(id);
                }
            });
        }
    }

    fitToFeatures(features) {
        if (!features || features.length === 0) return;

        const bounds = new mapboxgl.LngLatBounds();
        features.forEach(f => {
            if (f.geometry && f.geometry.coordinates) {
                bounds.extend(f.geometry.coordinates);
            }
        });

        if (!bounds.isEmpty()) {
            this.map.fitBounds(bounds, { padding: 50, duration: 1000 });
        }
    }

    renderLayers() {
        if (!this.overlay) return;

        let layers = [];

        if (this.currentLayerType === 'polygon') {
            layers = this.createPolygonLayers();
        } else if (this.currentLayerType === 'line') {
            layers = this.createLineLayers();
        } else {
            // Point layers based on render mode
            switch (this.currentRenderMode) {
                case 'heatmap':
                    layers = this.createHeatmapLayers();
                    break;
                case 'hexagon':
                    layers = this.createHexagonLayers();
                    break;
                default:
                    layers = this.createScatterLayers();
            }
        }

        this.overlay.setProps({ layers });
    }

    // === POINT LAYERS ===

    createScatterLayers() {
        const radius = parseInt(document.getElementById('scatter-radius')?.value || 8);
        const opacity = parseInt(document.getElementById('scatter-opacity')?.value || 80) / 100;

        // Update display values
        const radiusVal = document.getElementById('scatter-radius-val');
        const opacityVal = document.getElementById('scatter-opacity-val');
        if (radiusVal) radiusVal.textContent = radius;
        if (opacityVal) opacityVal.textContent = Math.round(opacity * 100);

        return [
            new deck.ScatterplotLayer({
                id: 'scatter-layer',
                data: this.currentData,
                getPosition: d => d.position,
                getRadius: radius * 100,
                getFillColor: d => [...this.getPointColor(d.properties).slice(0, 3), Math.round(opacity * 255)],
                pickable: true,
                onHover: info => this.showTooltip(info),
                onClick: info => this.handlePointClick(info),
                radiusMinPixels: radius,
                radiusMaxPixels: radius * 3
            })
        ];
    }

    createHeatmapLayers() {
        const radius = parseInt(document.getElementById('heat-radius')?.value || 30);
        const intensity = parseInt(document.getElementById('heat-intensity')?.value || 1);

        const radiusVal = document.getElementById('heat-radius-val');
        const intensityVal = document.getElementById('heat-intensity-val');
        if (radiusVal) radiusVal.textContent = radius;
        if (intensityVal) intensityVal.textContent = intensity;

        return [
            new deck.HeatmapLayer({
                id: 'heatmap-layer',
                data: this.currentData,
                getPosition: d => d.position,
                getWeight: 1,
                radiusPixels: radius,
                intensity: intensity,
                threshold: 0.05,
                colorRange: [
                    [65, 182, 196],
                    [127, 205, 187],
                    [199, 233, 180],
                    [237, 248, 177],
                    [255, 255, 204],
                    [255, 237, 160],
                    [254, 217, 118],
                    [254, 178, 76],
                    [253, 141, 60],
                    [252, 78, 42],
                    [227, 26, 28],
                    [189, 0, 38]
                ]
            })
        ];
    }

    createHexagonLayers() {
        const radius = parseInt(document.getElementById('hex-radius')?.value || 5000);
        const elevation = parseInt(document.getElementById('hex-elevation')?.value || 100);

        const radiusVal = document.getElementById('hex-radius-val');
        const elevationVal = document.getElementById('hex-elevation-val');
        if (radiusVal) radiusVal.textContent = Math.round(radius / 1000);
        if (elevationVal) elevationVal.textContent = elevation;

        return [
            new deck.HexagonLayer({
                id: 'hexagon-layer',
                data: this.currentData,
                getPosition: d => d.position,
                radius: radius,
                elevationScale: elevation,
                elevationRange: [0, 3000],
                extruded: true,
                pickable: true,
                colorRange: [
                    [65, 182, 196],
                    [127, 205, 187],
                    [199, 233, 180],
                    [237, 248, 177],
                    [255, 255, 204],
                    [254, 217, 118],
                    [254, 178, 76],
                    [253, 141, 60],
                    [227, 26, 28]
                ]
            })
        ];
    }

    // === POLYGON LAYERS ===

    createPolygonLayers() {
        return [
            new deck.GeoJsonLayer({
                id: 'polygon-layer',
                data: this.currentGeojson,
                filled: true,
                stroked: true,
                extruded: false,
                getFillColor: f => this.getPolygonColor(f.properties),
                getLineColor: [255, 255, 255, 120],
                getLineWidth: 1,
                lineWidthMinPixels: 1,
                pickable: true,
                onHover: info => this.showPolygonTooltip(info),
                onClick: info => this.handlePolygonClick(info),
                autoHighlight: true,
                highlightColor: [255, 255, 0, 100]
            })
        ];
    }

    // === LINE LAYERS ===

    createLineLayers() {
        const paths = [];
        
        this.currentGeojson.features.forEach(f => {
            const geom = f.geometry;
            const props = f.properties;
            
            if (geom.type === 'LineString') {
                paths.push({ path: geom.coordinates, properties: props });
            } else if (geom.type === 'MultiLineString') {
                geom.coordinates.forEach(line => {
                    paths.push({ path: line, properties: props });
                });
            }
        });

        return [
            new deck.PathLayer({
                id: 'line-layer',
                data: paths,
                getPath: d => d.path,
                getColor: d => this.getLineColor(d.properties),
                getWidth: 3,
                widthMinPixels: 2,
                widthMaxPixels: 10,
                pickable: true,
                onHover: info => this.showLineTooltip(info),
                onClick: info => this.handleLineClick(info),
                autoHighlight: true,
                highlightColor: [255, 255, 0, 200]
            })
        ];
    }

    // === COLORS ===

    getPointColor(props) {
        // First check if color is provided (from analysis results like clustering)
        if (props?.color) {
            return this.hexToRgba(props.color, 220);
        }
        
        // Fallback to commodity-based colors
        const commodity = (props?.major_comm || '').toLowerCase();
        if (commodity.includes('gold')) return [255, 215, 0, 220];
        if (commodity.includes('copper')) return [184, 115, 51, 220];
        if (commodity.includes('silver')) return [192, 192, 192, 220];
        if (commodity.includes('iron')) return [139, 69, 19, 220];
        if (commodity.includes('zinc')) return [100, 149, 237, 220];
        return [231, 76, 60, 220];
    }

    // Convert hex color to RGBA array
    hexToRgba(hex, alpha = 255) {
        // Remove # if present
        hex = hex.replace('#', '');
        
        // Parse hex values
        const r = parseInt(hex.substring(0, 2), 16);
        const g = parseInt(hex.substring(2, 4), 16);
        const b = parseInt(hex.substring(4, 6), 16);
        
        return [r, g, b, alpha];
    }

    getPolygonColor(props) {
        const litho = (props?.litho_fmly || props?.main_litho || '').toLowerCase();
        if (litho.includes('volcanic')) return [192, 57, 43, 180];
        if (litho.includes('igneous')) return [231, 76, 60, 180];
        if (litho.includes('plutonic') || litho.includes('granite')) return [219, 112, 147, 180];
        if (litho.includes('sedimentary')) return [210, 180, 140, 180];
        if (litho.includes('metamorphic')) return [128, 0, 128, 180];
        if (litho.includes('polylithologic')) return [46, 139, 87, 180];
        return [100, 149, 237, 180];
    }

    getLineColor(props) {
        const type = (props?.newtype || '').toLowerCase();
        if (type.includes('fault')) return [255, 0, 0, 255];
        if (type.includes('contact')) return [0, 255, 0, 255];
        if (type.includes('thrust')) return [255, 165, 0, 255];
        return [128, 128, 128, 255];
    }

    // === TOOLTIPS ===

    showTooltip(info) {
        const tooltip = document.getElementById('tooltip-2d');
        if (!info.object) {
            if (tooltip) tooltip.style.display = 'none';
            return;
        }

        const d = info.object;
        const p = d.properties || {};
        
        let html = `<div class="tooltip-header">${p.eng_name || p.sampleid || p.borehole_i || 'Site'}</div>`;
        if (p.major_comm) html += `<div class="tooltip-row"><span>Commodity:</span> ${p.major_comm}</div>`;
        if (p.region) html += `<div class="tooltip-row"><span>Region:</span> ${p.region}</div>`;
        if (p.geology) html += `<div class="tooltip-row"><span>Geology:</span> ${p.geology}</div>`;
        html += `<div class="tooltip-coords">📍 ${d.latitude?.toFixed(5)}, ${d.longitude?.toFixed(5)}</div>`;

        this._showTooltipElement(html, info.x, info.y);
    }

    showPolygonTooltip(info) {
        const tooltip = document.getElementById('tooltip-2d');
        if (!info.object) {
            if (tooltip) tooltip.style.display = 'none';
            return;
        }

        const p = info.object.properties || {};
        let html = `<div class="tooltip-header">${p.unit_name || 'Geological Area'}</div>`;
        if (p.main_litho) html += `<div class="tooltip-row"><span>Lithology:</span> ${p.main_litho}</div>`;
        if (p.litho_fmly) html += `<div class="tooltip-row"><span>Family:</span> ${p.litho_fmly}</div>`;
        if (p.era) html += `<div class="tooltip-row"><span>Era:</span> ${p.era}</div>`;
        if (p.terrane) html += `<div class="tooltip-row"><span>Terrane:</span> ${p.terrane}</div>`;

        this._showTooltipElement(html, info.x, info.y);
    }

    showLineTooltip(info) {
        const tooltip = document.getElementById('tooltip-2d');
        if (!info.object) {
            if (tooltip) tooltip.style.display = 'none';
            return;
        }

        const p = info.object.properties || {};
        let html = `<div class="tooltip-header">${p.newtype || 'Feature'}</div>`;
        if (p.shape_leng) {
            html += `<div class="tooltip-row"><span>Length:</span> ${(parseFloat(p.shape_leng) / 1000).toFixed(1)} km</div>`;
        }

        this._showTooltipElement(html, info.x, info.y);
    }

    _showTooltipElement(html, x, y) {
        let tooltip = document.getElementById('tooltip-2d');
        if (!tooltip) {
            tooltip = document.createElement('div');
            tooltip.id = 'tooltip-2d';
            tooltip.className = 'map-tooltip';
            document.getElementById('view-map2d')?.appendChild(tooltip);
        }
        
        tooltip.innerHTML = html;
        tooltip.style.display = 'block';
        tooltip.style.left = (x + 10) + 'px';
        tooltip.style.top = (y + 10) + 'px';
    }

    // === CLICK HANDLERS ===

    handlePointClick(info) {
        if (!info.object) return;
        const d = info.object;
        this.map.flyTo({ center: [d.longitude, d.latitude], zoom: 12, duration: 1000 });
        document.getElementById('zoom-out-btn')?.classList.remove('hidden');
    }

    handlePolygonClick(info) {
        if (!info.object || !info.coordinate) return;
        this.map.flyTo({ center: info.coordinate, zoom: 10, duration: 1000 });
        document.getElementById('zoom-out-btn')?.classList.remove('hidden');
    }

    handleLineClick(info) {
        if (!info.object || !info.coordinate) return;
        this.map.flyTo({ center: info.coordinate, zoom: 11, duration: 1000 });
        document.getElementById('zoom-out-btn')?.classList.remove('hidden');
    }

    zoomOutToAll() {
        document.getElementById('zoom-out-btn')?.classList.add('hidden');
        if (this.originalBounds) this.fitBounds(this.originalBounds);
    }

    fitBounds(bounds) {
        if (!bounds || !this.map) return;
        this.map.fitBounds([
            [bounds.min_lon, bounds.min_lat],
            [bounds.max_lon, bounds.max_lat]
        ], { padding: 50, duration: 1000 });
    }
}

let map2d = null;
