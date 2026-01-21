"""
=============================================================================
GEOSPATIAL ORCHESTRATOR
=============================================================================
Main controller that routes user input to either:
1. SQL Generator (for data queries)
2. Spatial Analysis Agent (for analysis requests)

Flow:
    User Input → Is it an analysis request?
                    ↓ NO              ↓ YES
              SQL Generator      Analysis Agent
                    ↓                   ↓
              Execute Query      Run Analysis
                    ↓                   ↓
              Return Data +      Return Results +
              Suggest Analyses   Visualization
=============================================================================
"""

import logging
from typing import Dict, Any, Optional, Tuple

from tools.tool1_sql_generator import get_sql_generator
from tools.spatial_analysis_agent import get_spatial_analysis_agent
from tools.analysis_visualizer import get_analysis_visualizer

logger = logging.getLogger(__name__)


class GeospatialOrchestrator:
    """
    Main orchestrator for geospatial queries and analysis.
    
    Handles:
    - Routing between SQL generator and analysis agent
    - Storing query results for subsequent analysis
    - Generating visualization data
    """
    
    def __init__(self):
        self.sql_generator = get_sql_generator()
        self.analysis_agent = get_spatial_analysis_agent()
        self.visualizer = get_analysis_visualizer()
        
        # State tracking
        self.last_query_result = None
        self.pending_analysis = False
    
    async def process(self, user_input: str) -> Dict[str, Any]:
        """
        Process user input and return appropriate response.
        
        Args:
            user_input: Natural language query or analysis request
            
        Returns:
            Response dict with data, visualizations, and suggestions
        """
        user_input = user_input.strip()
        
        if not user_input:
            return {
                "success": False,
                "error": "Empty input",
                "response": "Please enter a query."
            }
        
        # Check if this is an analysis request (number or keyword)
        is_analysis, analysis_key = self.analysis_agent.is_analysis_request(user_input)
        
        if is_analysis and analysis_key:
            return await self._handle_analysis_request(analysis_key)
        else:
            # Clear any pending analysis state when new query comes in
            self.analysis_agent.clear_pending()
            return await self._handle_data_query(user_input)
    
    async def _handle_data_query(self, query: str) -> Dict[str, Any]:
        """
        Handle a data query (goes to SQL generator).
        """
        logger.info(f"Processing data query: {query[:100]}...")
        
        try:
            # Execute the SQL query
            result = await self.sql_generator.execute(query)
            
            if not result.get("success"):
                return {
                    "success": False,
                    "error": result.get("error", "Query failed"),
                    "response": f"Sorry, I couldn't process that query: {result.get('error', 'Unknown error')}",
                    "sql_query": result.get("sql_query")
                }
            
            # Store for potential analysis
            self.last_query_result = result
            
            # Get analysis suggestions
            data = result.get("data", [])
            query_type = result.get("query_type", "point")
            tables_used = result.get("tables_used", [])
            
            suggestions = self.analysis_agent.get_analysis_suggestions(
                data=data,
                query_type=query_type,
                tables_used=tables_used,
                original_query=query
            )
            
            # Store SQL for potential re-use
            self.analysis_agent.last_sql = result.get("sql_query")
            
            # Build response
            row_count = result.get("row_count", 0)
            description = result.get("description", "")
            
            # Build visualization for map
            visualization = self._build_query_visualization(data, query_type)
            
            response_text = self._build_query_response(
                description=description,
                row_count=row_count,
                query_type=query_type,
                suggestions=suggestions
            )
            
            return {
                "success": True,
                "response": response_text,
                "data": data,
                "row_count": row_count,
                "query_type": query_type,
                "sql_query": result.get("sql_query"),
                "visualization": visualization,
                "analysis_available": suggestions.get("can_analyze", False),
                "analysis_options": suggestions.get("analyses_available", [])
            }
            
        except Exception as e:
            logger.error(f"Query processing failed: {e}")
            return {
                "success": False,
                "error": str(e),
                "response": f"An error occurred: {str(e)}"
            }
    
    async def _handle_analysis_request(self, analysis_key: str) -> Dict[str, Any]:
        """
        Handle an analysis request.
        """
        logger.info(f"Processing analysis request: {analysis_key}")
        
        try:
            # Run the analysis
            result = await self.analysis_agent.run_analysis(analysis_key)
            
            if not result.get("success"):
                return {
                    "success": False,
                    "error": result.get("error", "Analysis failed"),
                    "response": f"Analysis failed: {result.get('error', 'Unknown error')}"
                }
            
            # Generate visualization
            visualization = self.visualizer.generate_visualization(
                analysis_type=result.get("analysis_type"),
                analysis_results=result,
                data=result.get("data", [])
            )
            
            return {
                "success": True,
                "response": result.get("summary", "Analysis completed."),
                "analysis_type": result.get("analysis_type"),
                "results": result.get("results"),
                "data": result.get("data"),
                "visualization": visualization,
                "is_analysis_result": True
            }
            
        except Exception as e:
            logger.error(f"Analysis failed: {e}")
            return {
                "success": False,
                "error": str(e),
                "response": f"Analysis error: {str(e)}"
            }
    
    def _build_query_visualization(
        self,
        data: list,
        query_type: str
    ) -> Dict[str, Any]:
        """Build visualization data for query results."""
        import json as json_module
        
        features = []
        
        for row in data:
            # Handle polygon/line data (check first since they have geojson_geom)
            if "geojson_geom" in row and row["geojson_geom"]:
                try:
                    geom = row["geojson_geom"]
                    if isinstance(geom, str):
                        geom = json_module.loads(geom)
                    
                    features.append({
                        "type": "Feature",
                        "geometry": geom,
                        "properties": {
                            k: v for k, v in row.items()
                            if k not in ["geom", "geojson_geom"]
                        }
                    })
                except Exception as e:
                    logger.debug(f"Failed to parse geojson_geom: {e}")
            
            # Handle point data (latitude/longitude columns)
            elif query_type == "point":
                lat = row.get("latitude") or row.get("lat")
                lon = row.get("longitude") or row.get("lon") or row.get("lng")
                
                if lat and lon:
                    features.append({
                        "type": "Feature",
                        "geometry": {
                            "type": "Point",
                            "coordinates": [float(lon), float(lat)]
                        },
                        "properties": {
                            k: v for k, v in row.items()
                            if k not in ["geom", "geojson_geom", "latitude", "longitude", "lat", "lon", "lng"]
                        }
                    })
        
        return {
            "geojson": {
                "type": "FeatureCollection",
                "features": features
            },
            "layer_type": query_type,
            "feature_count": len(features)
        }
    
    def _build_query_response(
        self,
        description: str,
        row_count: int,
        query_type: str,
        suggestions: Dict[str, Any]
    ) -> str:
        """Build the response text for a query."""
        
        type_word = {
            "point": "point",
            "line": "line",
            "polygon": "area"
        }.get(query_type, "feature")
        
        plural = "s" if row_count != 1 else ""
        
        lines = []
        
        if description:
            lines.append(description)
            lines.append("")
        
        lines.append(f"Found **{row_count}** {type_word}{plural}.")
        
        # Add analysis suggestions if available
        if suggestions.get("can_analyze") and suggestions.get("suggestion_text"):
            lines.append("")
            lines.append(suggestions["suggestion_text"])
        
        return "\n".join(lines)
    
    def clear_state(self):
        """Clear all stored state."""
        self.last_query_result = None
        self.pending_analysis = False
        self.analysis_agent.clear_pending()


# =============================================================================
# SIMPLE API WRAPPER
# =============================================================================

class SimpleGeospatialAPI:
    """
    Simple API wrapper for easy integration.
    
    Usage:
        api = SimpleGeospatialAPI()
        result = await api.query("show gold deposits in Makkah")
        print(result["response"])
        
        # User selects analysis
        result = await api.query("1")  # Run clustering
        print(result["response"])
    """
    
    def __init__(self):
        self.orchestrator = GeospatialOrchestrator()
    
    async def query(self, user_input: str) -> Dict[str, Any]:
        """Process a user query or analysis request."""
        return await self.orchestrator.process(user_input)
    
    def reset(self):
        """Reset all state."""
        self.orchestrator.clear_state()


# =============================================================================
# SINGLETON
# =============================================================================

_orchestrator: Optional[GeospatialOrchestrator] = None


def get_orchestrator() -> GeospatialOrchestrator:
    """Get or create the global orchestrator."""
    global _orchestrator
    if _orchestrator is None:
        _orchestrator = GeospatialOrchestrator()
    return _orchestrator
